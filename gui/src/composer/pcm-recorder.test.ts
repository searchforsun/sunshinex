import { describe, expect, it } from 'vitest';
import { encodeWav, floatToInt16, resampleLinear } from './pcm-recorder';

/** encodeWav 直测(2026-12-05 桌面语音输入):44 字节头字段逐位锚(RIFF/WAVE/采样率/位深/数据长)
 *  + 采样钳制(>1→0x7fff、<-1→-0x8000)+ 空采样=纯头。任一失守即厂商端点拒收音频。 */

const rdStr = (buf: ArrayBuffer, off: number, len: number): string => {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(new DataView(buf).getUint8(off + i));
  return s;
};

describe('encodeWav(Float32 → 16-bit PCM mono WAV)', () => {
  it('头字段:RIFF/WAVE/fmt PCM/单声道/采样率/位深/数据长逐位正确', () => {
    const buf = encodeWav(new Float32Array([0, 0, 0, 0]), 16000);
    expect(buf.byteLength).toBe(44 + 8);
    expect(rdStr(buf, 0, 4)).toBe('RIFF');
    expect(rdStr(buf, 8, 4)).toBe('WAVE');
    expect(rdStr(buf, 12, 4)).toBe('fmt ');
    const v = new DataView(buf);
    expect(v.getUint32(16, true)).toBe(16); // fmt 块长
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(16000); // 采样率
    expect(v.getUint32(28, true)).toBe(32000); // 字节率=rate×2
    expect(v.getUint16(32, true)).toBe(2); // 块对齐
    expect(v.getUint16(34, true)).toBe(16); // 位深
    expect(rdStr(buf, 36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(8); // 数据长=4 样本×2B
    expect(v.getUint32(4, true)).toBe(36 + 8); // RIFF 块长
  });

  it('采样钳制:[-1,1] 外截断;0→0,1→0x7fff,-1→-0x8000', () => {
    const buf = encodeWav(new Float32Array([2, -2, 0, 1, -1]), 48000);
    const v = new DataView(buf);
    expect(v.getInt16(44 + 0 * 2, true)).toBe(0x7fff); // 2 → 钳到 1
    expect(v.getInt16(44 + 1 * 2, true)).toBe(-0x8000); // -2 → 钳到 -1
    expect(v.getInt16(44 + 2 * 2, true)).toBe(0);
    expect(v.getInt16(44 + 3 * 2, true)).toBe(0x7fff);
    expect(v.getInt16(44 + 4 * 2, true)).toBe(-0x8000);
  });

  it('空采样=纯 44 字节头', () => {
    const buf = encodeWav(new Float32Array([]), 16000);
    expect(buf.byteLength).toBe(44);
    expect(new DataView(buf).getUint32(40, true)).toBe(0);
  });
});

describe('floatToInt16(流式分片与 encodeWav 共用转换)', () => {
  it('钳制越界并保留符号半轴幅度（-1→-32768、1→32767、0.5→16383）', () => {
    const out = floatToInt16(new Float32Array([2, -2, 0, 1, -1, 0.5, -0.5]));
    expect(Array.from(out)).toEqual([32767, -32768, 0, 32767, -32768, 16383, -16384]);
  });
});

describe('resampleLinear(麦克风率→流式上行率)', () => {
  it('同率原样返回；空输入原样返回', () => {
    const a = new Float32Array([0.1, 0.2, 0.3]);
    expect(resampleLinear(a, 48000, 48000)).toBe(a);
    expect(resampleLinear(new Float32Array([]), 48000, 24000).length).toBe(0);
  });

  it('输出长度=round(n×to/from)，首尾锚定、中间线性插值', () => {
    const out = resampleLinear(new Float32Array([0, 1, 0, 1]), 4, 2);
    expect(Array.from(out)).toEqual([0, 1]);
    const out2 = resampleLinear(new Float32Array([0, 1]), 2, 3);
    expect(out2.length).toBe(3); // round(2×3/2)=3
    expect(out2[0]).toBe(0);
    expect(out2[1]).toBeCloseTo(0.5, 5);
    expect(out2[2]).toBe(1);
  });
});
