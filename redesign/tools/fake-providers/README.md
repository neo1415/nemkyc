# Fake identity and document providers

Local stand-ins for the paid services, speaking each one's **real wire format**, so the production
client code runs unchanged in tests: request building, credential headers, TLS, gRPC, parsing,
retries, error mapping, usage and cost rows. Nothing here talks to the internet.

This is different from `MOCK_IDENTITY_PROVIDERS=true`, which swaps the whole client function for a
canned answer. That flag is still useful for quick demos, but the proof that going live needs only
valid keys is `redesign/tools/e2e/live-path.cjs`, which runs the real backend against these fakes.

| Fake | Real service | Default port | What the production code calls |
| --- | --- | --- | --- |
| `datapro.cjs` | Datapro NIN | 4611 (HTTPS) | `GET {DATAPRO_API_URL}/verifynin/?regNo=<11 digits>`, header `SERVICEID` |
| `verifydata.cjs` | VerifyData (villextra) CAC | 4612 (HTTPS) | `POST {VERIFYDATA_API_URL}/api/ValidateRcNumber/Initiate`, JSON `{rcNumber, secretKey}` |
| `documentai.cjs` | Google Document AI | 4613 (gRPC over TLS) | `DocumentProcessorService/ProcessDocument`, self-signed JWT from the service account |
| `gemini.cjs` | Gemini API | 4614 (HTTPS) | `POST {GEMINI_API_BASE_URL}/v1beta/models/{model}:generateContent`, header `x-goog-api-key` |
| control | — | 4610 (HTTP) | `GET /health`, `GET /calls?provider=`, `POST /reset`, `POST /gemini/next` |

## Run

```sh
node redesign/tools/fake-providers/server.cjs --dir /tmp/fakes        # prints the env and stays up
```

It writes `/tmp/fakes/fake-providers.env`: a throwaway TLS certificate (made with `openssl`), a
fake service-account JSON, and the variables that point the backend at the fakes:

```
DATAPRO_API_URL=https://127.0.0.1:4611        DATAPRO_SERVICE_ID=FAKE-DATAPRO-SERVICEID-0001
VERIFYDATA_API_URL=https://127.0.0.1:4612     VERIFYDATA_SECRET_KEY=sk_fake_verifydata_0123456789abcdef
GOOGLE_APPLICATION_CREDENTIALS=<dir>/fake-google-service-account.json
GOOGLE_CLOUD_PROJECT_ID=fake-docai-project    DOCUMENT_AI_LOCATION=eu    DOCUMENT_AI_PROCESSOR_ID=fakeprocessor0001
DOCUMENT_AI_API_ENDPOINT=127.0.0.1:4613
GEMINI_API_BASE_URL=https://127.0.0.1:4614    GEMINI_API_KEY=<fake key>
NODE_EXTRA_CA_CERTS=<dir>/tls-cert.pem        GRPC_DEFAULT_SSL_ROOTS_FILE_PATH=<dir>/tls-cert.pem
```

`NODE_EXTRA_CA_CERTS` makes Node's HTTPS trust the fake certificate (read only at process start);
gRPC ignores it and reads `GRPC_DEFAULT_SSL_ROOTS_FILE_PATH` instead. In code, `start({ dir, ports })`
from `server.cjs` returns `{ env, calls(provider), reset(), queueGemini(), close() }`; port `0`
picks a free one.

## Credentials are checked on every request

| Fake | Missing or wrong key | What the backend shows |
| --- | --- | --- |
| Datapro | HTTP 401, `ResponseInfo` "Authorization failed" | `CREDENTIALS_REJECTED`: "Provider rejected credentials: Datapro refused our DATAPRO_SERVICE_ID" |
| VerifyData | HTTP 400, `statusCode: "FF"` | `CREDENTIALS_REJECTED` / `INVALID_SECRET_KEY` |
| Document AI | gRPC 16 UNAUTHENTICATED (the JWT's RS256 signature is checked against the service account's public key; a wrong processor name is 7 PERMISSION_DENIED) | 503 "Document verification is temporarily unavailable" |
| Gemini | 400 `API_KEY_INVALID` in the Google error envelope | — |

## Scenarios: the last two digits of the NIN or RC number

| Ending | Datapro | VerifyData |
| --- | --- | --- |
| `01` not found | 200, `ResponseCode "01"`, `ResponseData: null` | 200, `success: false`, `statusCode: 404` |
| `02` invalid input | 400 | 400, `statusCode: 400` |
| `03` insufficient balance | 402 | 400, `statusCode: "IB"` |
| `04` 5xx on every try | 503 HTML page | 500 |
| `05` no answer | never answers (the client's timeout fires) | same |
| `06` bad-credentials code | 200, `ResponseCode "87"` | 400, `FF` |
| `07` network code | 200, `ResponseCode "88"` | 400, `BR` |
| `08` no active service | 200, `ResponseCode "03"` "No active service" | 400, `EE` |
| `09` empty body | 200, empty | same |
| `10` not JSON | 200, HTML | same |
| `11` flaky | 502 on the first try, then success | 500, then success |
| anything else | success: TEST / CUSTOMER, Male, `DateOfBirth "01-Jan-1990"`, `birthdate "01/01/1990"` | success: TEST COMPANY LTD, `registrationDate "2010-01-01"`, `companyStatus "Verified"` |

Document AI and Gemini pick the outcome from a marker in the content:
`FAKE_DOCAI:cac|individual|naicom|blank|corrupt|quota|unavailable` (the document text and page
count, counted from `/Type /Page` in a PDF, come back in the real `Document` message), and
`FAKE_GEMINI:quota|overloaded|internal|safety|blocked|max_tokens|bad_json|timeout` in the prompt.
Gemini otherwise answers JSON shaped by `generationConfig.responseSchema`, or the next answer queued
with `POST /gemini/next`.

## Gemini base URL convention

No backend or frontend code calls Gemini today (the `gemini*` files in `src/` are a naming leftover:
their OCR goes through `/api/document-ai/process`). Any future caller should read
`GEMINI_API_BASE_URL` (default `https://generativelanguage.googleapis.com`) and `GEMINI_API_KEY`,
and send the key in the `x-goog-api-key` header, so this fake can stand in for it.

## Where each wire-format detail comes from

From the vendors' documents kept in the repo (`.kiro/specs/identity-remediation/design.md`, the
Datapro sample response; `CAC_VERIFICATION_IMPLEMENTATION_PLAN.md` and `CAC_VS_NIN_COMPARISON.md`,
VerifyData) or Google's published API:

- Datapro: `GET /verifynin/?regNo=`, the `SERVICEID` header, the `ResponseInfo` / `ResponseData`
  envelope and every field name, `ResponseCode "00"` for success, `Source "NIMC"`, the date formats
  (`DateOfBirth "12-May-1969"`, `birthdate "20/01/1980"`), `MiddleName: null`, `Gender "Male"`, and
  the documented codes 200, 400, 401, 87, 88.
- VerifyData: the path, the JSON body with `secretKey`, the success envelope and field names, and
  the error codes FF (key), IB (balance), BR (contact admin), EE (no active service) on HTTP 400,
  plus HTTP 500.
- Document AI and Gemini: Google's public protos and REST reference (the fake loads the real protos
  from `@google-cloud/documentai` and `google-gax`).

Inferred from our code and the vendors' habits, so to confirm on the first live call:

- Datapro "not found": the documents give no example. The fake answers 200 with a non-`00` code and
  no data; the client treats any non-`00` code without a balance or credential meaning as "not found".
- Datapro 87 and 88 are listed as "codes"; they cannot be HTTP statuses, so they are read from
  `ResponseInfo.ResponseCode`. Balance problems and "no active service" are recognised by HTTP 402
  or by wording.
- Datapro `birthdate` and `DateOfBirth`: the vendor sample shows two different dates. The server
  matcher prefers `birthdate`; check which one matches the customer's real date of birth.
- VerifyData "not found": assumed to be HTTP 200 with `success: false`.
- Whether either vendor bills a "not found" lookup. Our rows bill it as ₦0.
