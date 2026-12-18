/**
 * 录音声波纹(语音输入录音态):横向声波条带——历史电平滚动从右往左流动(新帧尾追入右端,
 * 旧帧左移,约 80ms 一帧,14 条 4px 胶囊竖条)。纯色 currentColor 随主题单色,无黄色/无渐变。
 * 电平由 PcmRecorder.onLevel(窗口 RMS 归一到 0..1)经 useVoiceInput.levels 送入。
 */
export const VOICE_WAVE_BARS = 14;

export function VoiceWaveIndicator({ levels }: { levels: readonly number[] }): JSX.Element {
  const tail = levels.length >= VOICE_WAVE_BARS ? levels.slice(-VOICE_WAVE_BARS) : [...new Array<number>(VOICE_WAVE_BARS - levels.length).fill(0), ...levels];
  return (
    <span className="sx-voice-wave" aria-hidden="true">
      {tail.map((lv, i) => {
        const v = Math.max(0, Math.min(1, lv));
        return <span key={i} className="sx-voice-wave-bar" style={{ height: `${Math.round(4 + v * 8)}px` }} />;
      })}
    </span>
  );
}
