export const SURFACE_LIMITS = {
  /** 单块源码字节上限（UTF-16 code unit 近似） */
  maxBlockBytes: 128 * 1024,
  maxMessagesPerBlock: 500,
  maxComponentsPerSurface: 200,
  maxRenderDepth: 32,
} as const;
