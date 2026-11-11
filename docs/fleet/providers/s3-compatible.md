# S3-compatible storage with AWS Signature Version 4: contract for fleet code

- API: Amazon S3 REST API (namespace `http://s3.amazonaws.com/doc/2006-03-01/`), signed with AWS Signature Version 4 (`AWS4-HMAC-SHA256`). S3-compatible providers implement the same wire format; provider-specific endpoints and regions come from configuration.
- Read on: 2026-11-11
- Sources (official):
  - https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html (SigV4 algorithm; the current home of the algorithm text)
  - https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html
  - https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html
  - https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObject.html
  - https://docs.aws.amazon.com/AmazonS3/latest/API/API_Error.html (error codes)
  - Test vector: AWS's SigV4 test suite in the official awslabs repository, https://github.com/awslabs/aws-c-auth/tree/main/tests/aws-signing-test-suite/v4/get-vanilla
- Note: the S3 pages that used to hold the SigV4 walkthrough and the `examplebucket` PUT example (`AmazonS3/latest/API/sig-v4-header-based-auth.html`, `sigv4-auth-using-authorization-header.html`, `ErrorResponses.html`) now redirect to the S3 API index (checked 2026-11-11). The S3 PUT example could therefore not be read from official docs and is **not** quoted here.

## Signing a request (SigV4, header-based)

Helper functions (as defined by AWS):
- `Hex()` = lowercase base-16; `SHA256Hash()`; `HMAC-SHA256(key, data)`; `Trim()` removes leading/trailing whitespace; `Lowercase()`.
- `UriEncode()`: encode every byte except unreserved `A-Z a-z 0-9 - . _ ~`; space is `%20` (never `+`); each byte is `%` + two **uppercase** hex digits (e.g. `%1A`); encode `/` everywhere **except in the object key name** (`photos/Jan/sample.jpg` keeps its slashes). AWS recommends writing your own encoder rather than relying on the platform's.

### 1. Canonical request

```
<HTTPMethod>\n
<CanonicalURI>\n
<CanonicalQueryString>\n
<CanonicalHeaders>\n
<SignedHeaders>\n
<HashedPayload>
```

- `HTTPMethod`: `PUT`, `GET`, `DELETE`, ...
- `CanonicalURI`: URI-encoded absolute path from the `/` after the host up to `?`; `/` if empty. Slashes in the path are not encoded.
- `CanonicalQueryString`: encode each name and value separately with `UriEncode`, join as `name=value` with `&`, **sorted by name after encoding**. A parameter with no value is `name=` (e.g. `acl=`). No query: empty string (the newline is still written).
- `CanonicalHeaders`: one line per header, `Lowercase(name) + ":" + Trim(value) + "\n"`, sorted by name; sequential spaces in values collapse to one; multi-value headers are comma-joined. Must include `host` (HTTP/1.1) and every `x-amz-*` header sent; must include `content-type` if present. Do not sign hop-by-hop headers (`connection`, `user-agent`, `transfer-encoding`, `keep-alive`, `te`, `trailer`, `upgrade`, `proxy-authorization`, `proxy-authenticate`, `x-amzn-trace-id`).
  Because every header line ends in `\n` and the block is followed by the format's own `\n`, the canonical request has an **empty line** between the last header and `SignedHeaders` (see the test vector).
- `SignedHeaders`: the same header names, lowercase, sorted, joined by `;` (e.g. `host;x-amz-content-sha256;x-amz-date`).
- `HashedPayload`: `Hex(SHA256Hash(body))`; for no body `Hex(SHA256Hash(""))` = `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`. For S3 you may instead use the literal `UNSIGNED-PAYLOAD` as the hashed payload **and** send the same literal as `x-amz-content-sha256`.

### `x-amz-content-sha256` (S3)

**Required for Amazon S3 requests.** Its value is the same `HashedPayload` string used in the canonical request: the hex SHA-256 of the body, the empty-string hash when there is no body, or `UNSIGNED-PAYLOAD`. It must be signed (it is an `x-amz-*` header).

### `x-amz-date`

UTC in ISO 8601 basic format `YYYYMMDD'T'HHMMSS'Z'`, e.g. `20130524T000000Z`. The `YYYYMMDD` in the credential scope must be the same date. A clock far from the server's yields `RequestTimeTooSkewed` (403).

### 2. String to sign

```
AWS4-HMAC-SHA256\n
<RequestDateTime>\n
<CredentialScope>\n
<Hex(SHA256Hash(CanonicalRequest))>
```

No trailing newline. `RequestDateTime` = the `x-amz-date` value. `CredentialScope` = `YYYYMMDD/<region>/<service>/aws4_request` (lowercase; service is `s3` for S3).

### 3. Signing key

```
DateKey              = HMAC-SHA256("AWS4" + SecretAccessKey, "<YYYYMMDD>")
DateRegionKey        = HMAC-SHA256(DateKey, "<region>")
DateRegionServiceKey = HMAC-SHA256(DateRegionKey, "<service>")
SigningKey           = HMAC-SHA256(DateRegionServiceKey, "aws4_request")
```

Each step uses the previous binary result as the key.

### 4. Signature and Authorization header

`signature = Hex(HMAC-SHA256(SigningKey, StringToSign))` (64 lowercase hex chars).

```
Authorization: AWS4-HMAC-SHA256 Credential=<AccessKeyId>/<YYYYMMDD>/<region>/<service>/aws4_request, SignedHeaders=<signed-headers>, Signature=<signature>
```

One continuous line. No comma between `AWS4-HMAC-SHA256` and `Credential=`; the other parts are separated by commas (the test vector shows `, ` with a space).

Temporary credentials: add `X-Amz-Security-Token` and, for S3, sign it (include it in `CanonicalHeaders`).

## Operations

Addressing: virtual-hosted style `https://<bucket>.<endpoint>/<key>` as in the AWS syntax blocks (`Host: Bucket.s3.amazonaws.com`). Many S3-compatible providers use path style `https://<endpoint>/<bucket>/<key>`; then the bucket is part of `CanonicalURI`. Which style a provider needs is configuration, not documented here.

The fleet's streaming backup uploader uses 64 MiB parts and does not buffer a whole dump in memory. It is **built to the published spec, not observed live**. The captured official pages above do not state a multipart contract to quote, so this document does not present those request details as independently verified here.

### PutObject (single PUT)

```
PUT /<Key> HTTP/1.1
Host: <Bucket>.<endpoint>
Content-Length: <bytes>
Content-Type: <type>
x-amz-content-sha256: <hex sha256 of body | UNSIGNED-PAYLOAD>
x-amz-date: <YYYYMMDDTHHMMSSZ>
Authorization: AWS4-HMAC-SHA256 Credential=..., SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=...

<body>
```

Optional headers used here: `Content-MD5` (integrity; S3 errors if it does not match), `If-None-Match` (conditional write), `x-amz-meta-*` (user metadata, must be signed), `x-amz-storage-class`.

Response `200 OK`, empty body; headers `ETag` (quoted, e.g. `"1b2cf535f27731c974343645a3985328"`), optionally `x-amz-version-id`, `x-amz-checksum-*`. Documented example response (trimmed):

```
HTTP/1.1 200 OK
x-amz-request-id: 0A49CE4060975EAC
ETag: "1b2cf535f27731c974343645a3985328"
Content-Length: 0
```

### ListObjectsV2

```
GET /?list-type=2&prefix=<Prefix>[&continuation-token=<t>][&delimiter=<d>][&max-keys=<n>][&start-after=<k>][&encoding-type=url][&fetch-owner=true] HTTP/1.1
Host: <Bucket>.<endpoint>
```

- `list-type=2` selects V2. Canonical query for `?list-type=2&prefix=photos/` is `list-type=2&prefix=photos%2F` (values are `UriEncode`d, so `/` in a **query value** becomes `%2F`; names sorted: `continuation-token` < `delimiter` < `encoding-type` < `fetch-owner` < `list-type` < `max-keys` < `prefix` < `start-after`).
- `max-keys`: default and maximum 1,000.
- No request body (`x-amz-content-sha256` = empty-string hash).
- Response `200`, `application/xml`. Note: a 200 can still contain invalid XML; parse defensively.

Documented example (quoted, trimmed):

```xml
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>bucket</Name>
  <Prefix></Prefix>
  <NextContinuationToken>1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=</NextContinuationToken>
  <KeyCount>1000</KeyCount>
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>true</IsTruncated>
  <Contents>
    <Key>happyface.jpg</Key>
    <LastModified>2014-11-21T19:40:05.000Z</LastModified>
    <ETag>"70ee1738b6b21e2c8a43f3a5ab0eee71"</ETag>
    <Size>11</Size>
    <StorageClass>STANDARD</StorageClass>
  </Contents>
</ListBucketResult>
```

Fields: `IsTruncated` boolean, `Contents[]` {`Key` string, `LastModified` timestamp, `ETag` string (quoted), `Size` long, `StorageClass` string}, `KeyCount` integer, `MaxKeys` integer, `Prefix`, `Delimiter`, `CommonPrefixes[]` {`Prefix`}, `ContinuationToken`, `NextContinuationToken`, `StartAfter`, `EncodingType`.

Pagination: while `IsTruncated` is `true`, repeat with `continuation-token=<NextContinuationToken>` (the token is opaque). With `encoding-type=url`, keys in the response are percent-encoded and must be decoded.

### DeleteObject

```
DELETE /<Key>[?versionId=<id>] HTTP/1.1
Host: <Bucket>.<endpoint>
```

No body (empty-string hash). Response **`204 No Content`**, headers optionally `x-amz-delete-marker`, `x-amz-version-id`. Deleting a key that does not exist also answers 204 (stated in the docs for the conditional-delete headers); treat 204 as success either way.

## Errors

Error body is XML with `Code` and `Message` (the `Error` data type also has `Key`, `VersionId`). Codes relevant here (from API_Error):

| Code | HTTP |
|---|---|
| `AccessDenied` | 403 |
| `InvalidAccessKeyId` | 403 |
| `SignatureDoesNotMatch` | 403 (check secret key and signing method) |
| `RequestTimeTooSkewed` | 403 |
| `AuthorizationHeaderMalformed` | 400 |
| `BadDigest` (Content-MD5 mismatch) | 400 |
| `MissingContentLength` | 411 |
| `NoSuchBucket` | 404 |
| `NoSuchKey` | 404 |
| `InternalError` | 500 (retry) |
| `SlowDown` | 503 (reduce request rate, retry with backoff) |

Rate limits: not part of the S3 API contract; providers throttle with `503 SlowDown`.

## Test vector (quote exactly; from AWS's official SigV4 test suite, `get-vanilla`)

Context:

```json
{
    "credentials": {
        "access_key_id": "AKIDEXAMPLE",
        "secret_access_key": "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY"
    },
    "expiration_in_seconds": 3600,
    "normalize": true,
    "region": "us-east-1",
    "service": "service",
    "sign_body": false,
    "timestamp": "2015-08-30T12:36:00Z"
}
```

Request (`request.txt`):

```
GET / HTTP/1.1
Host:example.amazonaws.com
```

Canonical request (`header-canonical-request.txt`; lines end in `\n`; the last line has no trailing newline; note the empty 3rd line = empty query and the empty 6th line after the headers):

```
GET
/

host:example.amazonaws.com
x-amz-date:20150830T123600Z

host;x-amz-date
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

String to sign (`header-string-to-sign.txt`, no trailing newline):

```
AWS4-HMAC-SHA256
20150830T123600Z
20150830/us-east-1/service/aws4_request
bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63
```

Signature (`header-signature.txt`):

```
5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31
```

Signed request (`header-signed-request.txt`):

```
GET / HTTP/1.1
Host:example.amazonaws.com
X-Amz-Date:20150830T123600Z
Authorization:AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31
```

Contract tests should assert all three intermediate values: SHA-256 of the canonical request = `bb5797...7e63`, the string to sign, and the signature. This vector was recomputed locally on 2026-11-11 with the algorithm above and matched. It uses service `service` and does **not** send `x-amz-content-sha256`; it tests the generic SigV4 core. For S3 requests the code must additionally sign `x-amz-content-sha256` and use service `s3`.

## Not documented / uncertain

- The S3-specific SigV4 walkthrough and its `examplebucket` PUT/GET examples are no longer reachable on docs.aws.amazon.com (redirect to the S3 API index). No S3-specific (service `s3`, with `x-amz-content-sha256`) official vector could be quoted; only the generic `get-vanilla` vector.
- Whether S3 canonical URIs are encoded once (S3) versus twice (other services) is not stated on the IAM page read; the page only says not to encode `/` in the object key. S3 is widely known to use single encoding; confirm against a provider in a contract test.
- The old error page `ErrorResponses.html` (sample XML with `RequestId`/`Resource`) redirects away; only `Code`, `Message`, `Key`, `VersionId` from the `Error` data type are confirmed.
- Path-style versus virtual-hosted addressing and the region string are provider-specific (S3-compatible services differ).
- `XAmzContentSHA256Mismatch` (wrong payload hash) is not listed in the API_Error page read.
