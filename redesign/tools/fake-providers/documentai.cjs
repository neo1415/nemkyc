'use strict';

/**
 * Fake Google Document AI, speaking the same gRPC protocol the production client
 * (@google-cloud/documentai, DocumentProcessorServiceClient) uses by default:
 *   google.cloud.documentai.v1.DocumentProcessorService/ProcessDocument over TLS (HTTP/2),
 * loaded from the library's own .proto files, so request and response are encoded exactly as for
 * documentai.googleapis.com.
 *
 * What it checks, as Google does:
 *   - an "authorization: Bearer <token>" header. The production client signs a JWT itself with the
 *     service-account key (self-signed JWT, no token exchange); the fake verifies its RS256
 *     signature against the configured service account and its issuer. Missing or bad ->
 *     UNAUTHENTICATED (16).
 *   - name = projects/{project}/locations/{location}/processors/{processor}, for the configured
 *     processor; anything else -> PERMISSION_DENIED (7), the answer Google gives for a processor
 *     you cannot see.
 *   - rawDocument.content not empty, mimeType one of PDF/JPEG/PNG/TIFF/GIF/WEBP/BMP, and the bytes
 *     really being that type -> otherwise INVALID_ARGUMENT (3) "Unsupported input file format."
 *
 * The reply is a ProcessResponse { document: { mimeType, text, pages[], entities[] } } with one page
 * per PDF page. The text is an OCR transcript of a CAC certificate unless the file contains
 * FAKE_DOCAI:individual or FAKE_DOCAI:naicom. FAKE_DOCAI:quota -> RESOURCE_EXHAUSTED (8),
 * FAKE_DOCAI:unavailable -> UNAVAILABLE (14), FAKE_DOCAI:corrupt -> INVALID_ARGUMENT (3),
 * FAKE_DOCAI:blank -> a document with no text.
 */

const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../../..');
const req = (m) => require(require.resolve(m, { paths: [ROOT, path.join(ROOT, 'apps/backend')] }));
const { OCR_TEXT } = require('./fixtures.cjs');

const MIME_SIGNATURES = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/tiff': (b) => ['49492a00', '4d4d002a'].includes(b.subarray(0, 4).toString('hex')),
  'image/gif': (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': (b) => b.subarray(8, 12).toString('latin1') === 'WEBP',
  'image/bmp': (b) => b.subarray(0, 2).toString('latin1') === 'BM',
};

function verifyJwt(token, { publicKey, clientEmail }) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return 'not a JWT';
  let header;
  let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return 'unreadable JWT';
  }
  if (header.alg !== 'RS256') return `unexpected alg ${header.alg}`;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url'));
  if (!ok) return 'signature does not match the service account';
  if (claims.iss !== clientEmail) return `issuer ${claims.iss} is not ${clientEmail}`;
  if (claims.exp && claims.exp * 1000 < Date.now()) return 'token expired';
  return null;
}

function pageCount(buffer, mimeType) {
  if (mimeType !== 'application/pdf') return 1;
  const matches = buffer.toString('latin1').match(/\/Type\s*\/Page(?!s)\b/g);
  return Math.max(1, matches ? matches.length : 1);
}

function buildDocument(text, mimeType, pages) {
  const end = String(Buffer.byteLength(text, 'utf8'));
  return {
    uri: '',
    mimeType,
    text,
    pages: Array.from({ length: pages }, (_, i) => ({
      pageNumber: i + 1,
      dimension: { width: 1654, height: 2339, unit: 'pixels' },
      layout: {
        textAnchor: { textSegments: [{ startIndex: '0', endIndex: i === 0 ? end : '0' }] },
        confidence: 0.98,
        orientation: 'PAGE_UP',
      },
      detectedLanguages: [{ languageCode: 'en', confidence: 0.99 }],
    })),
    entities: [],
  };
}

function loadService() {
  const grpc = req('@grpc/grpc-js');
  const protoLoader = req('@grpc/proto-loader');
  // Both packages' main files live in build/src/; their .proto files in build/protos/.
  const protosOf = (pkg) => path.resolve(path.dirname(require.resolve(pkg, { paths: [ROOT, path.join(ROOT, 'apps/backend')] })), '../protos');
  const docaiProtos = protosOf('@google-cloud/documentai');
  const gaxProtos = protosOf('google-gax');
  const definition = protoLoader.loadSync('google/cloud/documentai/v1/document_processor_service.proto', {
    includeDirs: [docaiProtos, gaxProtos], keepCase: false, longs: String, enums: String, defaults: false, oneofs: true,
  });
  const pkg = grpc.loadPackageDefinition(definition);
  return { grpc, service: pkg.google.cloud.documentai.v1.DocumentProcessorService.service };
}

/**
 * Starts the gRPC server. Returns { port, close }.
 * @param {object} o { port, key, cert (PEM), serviceAccount: { client_email, private_key },
 *                     projectId, location, processorId, record }
 */
async function startDocumentAi(o) {
  const { grpc, service } = loadService();
  const publicKey = crypto.createPublicKey(o.serviceAccount.private_key);
  const expectedName = `projects/${o.projectId}/locations/${o.location}/processors/${o.processorId}`;
  const server = new grpc.Server();

  server.addService(service, {
    processDocument(call, callback) {
      const fail = (code, details, note) => {
        o.record({ provider: 'documentai', method: 'ProcessDocument', path: call.request.name, status: code, note });
        callback({ code, details });
      };
      const auth = (call.metadata.get('authorization')[0] || '').toString();
      if (!auth.startsWith('Bearer ')) {
        return fail(grpc.status.UNAUTHENTICATED, 'Request is missing required authentication credential. Expected OAuth 2 access token, login cookie or other valid authentication credential.', 'no token');
      }
      const problem = verifyJwt(auth.slice(7), { publicKey, clientEmail: o.serviceAccount.client_email });
      if (problem) return fail(grpc.status.UNAUTHENTICATED, 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.', problem);

      if (call.request.name !== expectedName) {
        return fail(grpc.status.PERMISSION_DENIED, `Permission 'documentai.processors.processApi' denied on resource '//documentai.googleapis.com/${call.request.name}' (or it may not exist).`, 'unknown processor');
      }
      const raw = call.request.rawDocument;
      const content = raw && raw.content ? Buffer.from(raw.content) : Buffer.alloc(0);
      const mimeType = raw && raw.mimeType;
      if (!content.length) return fail(grpc.status.INVALID_ARGUMENT, 'Document content is empty.', 'empty content');
      const signature = MIME_SIGNATURES[mimeType];
      if (!signature) return fail(grpc.status.INVALID_ARGUMENT, `Unsupported input file format. Mime type ${mimeType} is not supported.`, 'unsupported mime');
      if (!signature(content)) return fail(grpc.status.INVALID_ARGUMENT, 'Unsupported input file format.', 'bytes do not match mime type');

      const marker = (content.toString('latin1').match(/FAKE_DOCAI:(\w+)/) || [])[1] || 'cac';
      if (marker === 'quota') return fail(grpc.status.RESOURCE_EXHAUSTED, "Quota exceeded for quota metric 'Number of process requests' and limit 'Number of process requests per minute per region' of service 'documentai.googleapis.com'.", marker);
      if (marker === 'unavailable') return fail(grpc.status.UNAVAILABLE, 'The service is currently unavailable.', marker);
      if (marker === 'corrupt') return fail(grpc.status.INVALID_ARGUMENT, 'Unable to process the document: the file is corrupt or could not be parsed.', marker);

      const text = marker === 'blank' ? '' : (OCR_TEXT[marker] || OCR_TEXT.cac);
      const pages = pageCount(content, mimeType);
      o.record({ provider: 'documentai', method: 'ProcessDocument', path: call.request.name, status: 0, note: `ok ${marker} ${pages}p` });
      callback(null, { document: buildDocument(text, mimeType, pages) });
    },
  });

  const credentials = grpc.ServerCredentials.createSsl(null, [{ private_key: Buffer.from(o.key), cert_chain: Buffer.from(o.cert) }], false);
  const port = await new Promise((resolve, reject) => {
    server.bindAsync(`127.0.0.1:${o.port}`, credentials, (err, bound) => (err ? reject(err) : resolve(bound)));
  });
  return { port, close: () => new Promise((resolve) => server.tryShutdown(() => resolve())) };
}

module.exports = { startDocumentAi, verifyJwt, pageCount };
