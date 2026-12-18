/** 自定义请求参数校验原语已下沉 config/request-params（消除 config→model 反向依赖），
 *  原路径再导出保 model/GUI 消费面零改动。 */
export { RESERVED_REQUEST_PARAM_KEYS, VOICE_TRANSCRIBE_RESERVED_PARAM_KEYS, sanitizeRequestParams, type RequestParams } from '../config/request-params';
