/**
 * Volcengine API V4 Signature (HMAC-SHA256)
 *
 * Reference: https://www.volcengine.com/docs/6369/67269
 * Similar to AWS Signature V4, but uses "HMAC-SHA256" algorithm name
 * and "x-date" header instead of "x-amz-date".
 */

import crypto from "node:crypto";

interface SignParams {
  method: string;
  url: URL;
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}

function hmacSHA256(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash("sha256").update(data, "utf8").digest("hex");
}

function getSignatureKey(
  secretKey: string,
  dateStamp: string,
  region: string,
  service: string
): Buffer {
  const kDate = hmacSHA256(secretKey, dateStamp);
  const kRegion = hmacSHA256(kDate, region);
  const kService = hmacSHA256(kRegion, service);
  const kSigning = hmacSHA256(kService, "request");
  return kSigning;
}

/**
 * URI-encode per RFC 3986, optionally preserving '/'.
 */
function uriEncode(str: string, encodeSlash: boolean = true): string {
  let encoded = "";
  for (const ch of str) {
    if (
      (ch >= "A" && ch <= "Z") ||
      (ch >= "a" && ch <= "z") ||
      (ch >= "0" && ch <= "9") ||
      ch === "_" ||
      ch === "-" ||
      ch === "~" ||
      ch === "."
    ) {
      encoded += ch;
    } else if (ch === "/" && !encodeSlash) {
      encoded += ch;
    } else {
      const bytes = Buffer.from(ch, "utf8");
      for (const b of bytes) {
        encoded += "%" + b.toString(16).toUpperCase().padStart(2, "0");
      }
    }
  }
  return encoded;
}

export function signRequest(params: SignParams): Record<string, string> {
  const { method, url, body, accessKeyId, secretAccessKey, region, service } =
    params;

  // Timestamp
  const now = new Date();
  const dateStamp = now.toISOString().replace(/[-:]/g, "").slice(0, 8);
  const xDate = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";

  const credentialScope = `${dateStamp}/${region}/${service}/request`;

  // Payload hash
  const payloadHash = sha256Hex(body);

  // Headers to sign — lowercase keys, sorted
  const headersToSign: Record<string, string> = {
    host: url.host,
    "content-type": "application/json",
    "x-content-sha256": payloadHash,
    "x-date": xDate,
  };

  const signedHeaderKeys = Object.keys(headersToSign).sort();
  const signedHeaders = signedHeaderKeys.join(";");

  const canonicalHeaders = signedHeaderKeys
    .map((k) => `${k}:${headersToSign[k].trim()}\n`)
    .join("");

  // Canonical query string
  const queryPairs: Array<[string, string]> = [];
  url.searchParams.forEach((v, k) => queryPairs.push([k, v]));
  queryPairs.sort((a, b) => {
    const cmp = a[0].localeCompare(b[0]);
    return cmp !== 0 ? cmp : a[1].localeCompare(b[1]);
  });
  const canonicalQueryString = queryPairs
    .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
    .join("&");

  // Canonical URI
  const canonicalURI = uriEncode(url.pathname || "/", false);

  // Canonical request
  const canonicalRequest = [
    method.toUpperCase(),
    canonicalURI,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  // String to sign
  const stringToSign = [
    "HMAC-SHA256",
    xDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  // Derive signing key and compute signature
  const signingKey = getSignatureKey(
    secretAccessKey,
    dateStamp,
    region,
    service
  );
  const signature = hmacSHA256(signingKey, stringToSign).toString("hex");

  const authorization = `HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  // Return headers with original casing for the HTTP request
  return {
    Host: url.host,
    "Content-Type": "application/json",
    "X-Date": xDate,
    "X-Content-Sha256": payloadHash,
    Authorization: authorization,
  };
}
