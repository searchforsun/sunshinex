/**
 * 声纹麦(2026-12-05 语音输入轮,用户裁定「图标稍微设计一下,和别人又有些不同」):
 * 常规麦克风的实心胶囊头被三根声波短棒替代(中棒最高,轮廓仍读得出胶囊),下方保留话筒
 * 托架弧+尾杆——静态是「波形拼的话筒」,与 lucide Mic(实心胶囊)和裸均衡器(无托架)都
 * 不同形。录音态(active)三棒各自律动(scaleY 反相:短棒拔高、长棒呼吸),图标本身活起来;
 * 几何锚定 24 栅格 strokeWidth=2 圆帽,与 lucide 图标族同语言(光学字重一致)。
 */
export function VoiceWaveIcon({ size = 16, active = false }: { size?: number; active?: boolean }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={active ? 'sx-voice-ico active' : 'sx-voice-ico'}
    >
      {/* 声波棒组(代胶囊头):类名挂 CSS 律动动画(app.css .sx-voice-bar-*) */}
      <line className="sx-voice-bar sx-voice-b1" x1={7} y1={5.5} x2={7} y2={10} />
      <line className="sx-voice-bar sx-voice-b2" x1={12} y1={2.5} x2={12} y2={12.5} />
      <line className="sx-voice-bar sx-voice-b3" x1={17} y1={5.5} x2={17} y2={10} />
      {/* 托架弧+尾杆(锚定「这是话筒」) */}
      <path d="M5.5 10v1.5a6.5 6.5 0 0 0 13 0V10" />
      <path d="M12 18v3" />
    </svg>
  );
}
