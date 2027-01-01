export function jsonPost(url: string, body: unknown, headers?: HeadersInit): Request {
  const request = new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
  request.headers.set("content-type", "application/json");
  return request;
}
