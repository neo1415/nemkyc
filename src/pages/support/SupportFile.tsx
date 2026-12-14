import React, { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { attachmentUrl } from '@/services/supportApi';

/**
 * /support/file/:token, the address in support emails: hands the signed link to the server, which
 * checks it and sends the file. The server is on another address, so emails link here.
 */
const SupportFile: React.FC = () => {
  const { token = '' } = useParams();
  const url = attachmentUrl(token);
  useEffect(() => { window.location.replace(url); }, [url]);
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center text-foreground">
      <p className="text-lg font-semibold">Opening the file…</p>
      <p className="mt-2 text-muted-foreground">If nothing happens, <a href={url} className="font-semibold text-primary underline">open it here</a>.</p>
    </div>
  );
};

export default SupportFile;
