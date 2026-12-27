// A heartbeat with vimp_listing_address: {address: "host:port", key}. The address is listed only when the
// /info.json served there says listingKey = SHA-256(key), so nobody can list (or rename) someone else's server.
const MAX_REPLY = 64 * 1024;

export function parseAddress(address) {
  const m = /^([a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?):([0-9]{1,5})$/i.exec(String(address || ""));
  const port = m ? Number(m[2]) : 0;
  return port >= 1 && port <= 65535 ? { host: m[1], port } : null;
}

export const sha256hex = async (s) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");

// The launcher lists IPv4 only, so a name is resolved here (DNS over HTTPS).
export async function ipv4(host, fetcher = fetch) {
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return host;
  const res = await fetcher("https://cloudflare-dns.com/dns-query?type=A&name=" + encodeURIComponent(host),
    { headers: { accept: "application/dns-json" } });
  const answer = (await res.json()).Answer || [];
  return (answer.find((a) => a.type === 1) || {}).data || null;
}

// True when http://ip:port/info.json carries `hash`. `connect` is cloudflare:sockets'.
export async function proves(connect, ip, port, host, hash, timeoutMs = 3000) {
  let sock, timer;
  const read = async () => {
    sock = connect({ hostname: ip, port });
    const writer = sock.writable.getWriter();
    await writer.write(new TextEncoder().encode(`GET /info.json HTTP/1.1\r\nHost: ${host}:${port}\r\nConnection: close\r\n\r\n`));
    const reader = sock.readable.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (text.length < MAX_REPLY) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.includes(`"listingKey":"${hash}"`)) return true;
    }
    return false;
  };
  try {
    return await Promise.race([read(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), timeoutMs); })]);
  } catch (e) {
    return false;
  } finally {
    clearTimeout(timer);
    try { await sock.close(); } catch (e) {}
  }
}
