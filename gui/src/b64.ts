/** 字节/UTF-8 串 → base64 单点(2026-12-08 技术债轮收敛:use-voice-input/superellipse-aa 两份
 *  分块 btoa 内联与 pty-codec utf8ToB64 逐字节循环三写退役):分块转 binary string 再 btoa——
 *  避免超长参数触发 apply 栈溢。 */

/** 字节 → base64 */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** UTF-8 安全 string → base64(TextEncoder 字节 → bytesToBase64) */
export function utf8ToB64(s: string): string {
  return bytesToBase64(new TextEncoder().encode(s));
}
