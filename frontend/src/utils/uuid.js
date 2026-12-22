// 兼容非安全上下文（http://内网IP）与旧版浏览器的 UUID 生成工具。
// crypto.randomUUID 仅在安全上下文（https / localhost）且较新浏览器中可用；
// 内网 HTTP 部署或旧版浏览器下会缺失，导致 "crypto.randomUUID is not a function"。
// 这里按 randomUUID -> getRandomValues -> Math.random 三级降级，保证始终返回可用 ID。

const formatUuidV4 = (bytes) => {
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [];
  for (let i = 0; i < 16; i += 1) {
    hex.push(bytes[i].toString(16).padStart(2, '0'));
  }
  return `${hex[0]}${hex[1]}${hex[2]}${hex[3]}-${hex[4]}${hex[5]}-${hex[6]}${hex[7]}-${hex[8]}${hex[9]}-${hex[10]}${hex[11]}${hex[12]}${hex[13]}${hex[14]}${hex[15]}`;
};

const fromGetRandomValues = (cryptoImpl) => {
  const bytes = new Uint8Array(16);
  cryptoImpl.getRandomValues(bytes);
  return formatUuidV4(bytes);
};

let fallbackSeed = 0;

const fromMathRandom = () => {
  fallbackSeed = (fallbackSeed + 1) % 0x100000000;
  const time = Date.now().toString(16).padStart(12, '0').slice(-12);
  const seq = fallbackSeed.toString(16).padStart(8, '0').slice(-8);
  const randomHex = (len) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += Math.floor(Math.random() * 16).toString(16);
    }
    return out;
  };
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-4${seq.slice(0, 3)}-a${seq.slice(3, 6)}-${seq.slice(6, 8)}${randomHex(10)}`;
};

/**
 * 生成 UUID 字符串。
 * @param {Crypto} [cryptoImpl] 可注入的 crypto 实现，默认取 globalThis.crypto，便于测试。
 * @returns {string}
 */
export function createUuid(cryptoImpl = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined) {
  if (cryptoImpl && typeof cryptoImpl.randomUUID === 'function') {
    return cryptoImpl.randomUUID();
  }
  if (cryptoImpl && typeof cryptoImpl.getRandomValues === 'function') {
    return fromGetRandomValues(cryptoImpl);
  }
  return fromMathRandom();
}

export default createUuid;
