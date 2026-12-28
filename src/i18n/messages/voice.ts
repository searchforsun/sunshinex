import { defineMessages } from '../define';

/** VoicePane（语音输入设置页）域文案。值从被迁源逐字搬运（P4b 批 3）。 */
export const voiceMessages = defineMessages({
  'voice.action.addModel': {
    params: {},
    surface: 'button',
    context: 'Voice pane toolbar button that opens the add-voice-model dialog',
  },
  'voice.error.baseUrlRequired': {
    params: {},
    surface: 'error',
    context: 'Voice model dialog validation error when the base URL is empty',
  },
  'voice.error.modelRequired': {
    params: {},
    surface: 'error',
    context: 'Voice model dialog validation error when the model id is empty',
  },
  'voice.error.nameRequired': {
    params: {},
    surface: 'error',
    context: 'Voice model dialog validation error when the name is empty',
  },
  'voice.error.paramsJson': {
    params: {},
    surface: 'error',
    context: 'Voice model dialog validation error when the extra params text is not valid JSON',
  },
  'voice.error.paramsObject': {
    params: {},
    surface: 'error',
    context: 'Voice model dialog validation error when the extra params text parses to a non-object',
  },
  'voice.field.batchModel': {
    params: {},
    surface: 'label',
    context: 'Voice model dialog model-id field hint when the mode is batch transcription',
  },
  'voice.field.streamModel': {
    params: {},
    surface: 'label',
    context: 'Voice model dialog model-id field hint when the mode is realtime streaming',
  },
  'voice.field.switch': {
    params: {},
    surface: 'label',
    context: 'Voice pane master switch row title',
  },
  'voice.hint.mode': {
    params: {},
    surface: 'description',
    context: 'Voice model dialog mode field hint distinguishing live streaming from whole-utterance batch',
  },
  'voice.hint.switchModes': {
    params: {},
    surface: 'description',
    context: 'Voice pane master switch row description when at least one voice model is enabled',
  },
  'voice.hint.switchNeedsModel': {
    params: {},
    surface: 'description',
    context: 'Voice pane master switch row description when no enabled voice model exists yet',
  },
  'voice.mode.batch': {
    params: {},
    surface: 'label',
    context: 'Voice transcription mode chip and select option for whole-utterance batch transcription',
  },
  'voice.mode.stream': {
    params: {},
    surface: 'label',
    context: 'Voice transcription mode chip and select option for live streaming transcription',
  },
  'voice.modal.add': {
    params: {},
    surface: 'label',
    context: 'Voice pane add-model dialog title',
  },
  'voice.modal.edit': {
    params: {},
    surface: 'label',
    context: 'Voice pane edit-model dialog title',
  },
  'voice.probe.compatible': {
    params: {},
    surface: 'notice',
    context: 'Toast after the automatic voice-model protocol probe succeeds and the model stays enabled',
  },
  'voice.probe.incompatible': {
    params: {},
    surface: 'notice',
    context: 'Toast prefix after the automatic voice-model protocol probe fails; the raw error detail is appended by the caller',
  },
  'voice.probe.ok': {
    params: { name: 'string' },
    surface: 'notice',
    context: 'Toast after the per-entry voice model connection test succeeds for {name}',
  },
  'voice.status.empty': {
    params: {},
    surface: 'notice',
    context: 'Voice pane empty state when no voice model is configured',
  },
  'voice.status.inUse': {
    params: {},
    surface: 'label',
    context: 'Voice model card chip marking the entry currently bound as active stream or batch model',
  },
  'voice.title.models': {
    params: {},
    surface: 'label',
    context: 'Voice pane voice-models section heading',
  },
  'voice.error.dictationFallback': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when real-time dictation is unavailable and the hook switched to record-and-transcribe',
  },
  'voice.error.environment': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when speech recognition is unavailable in the current environment and the browser form is required',
  },
  'voice.error.langUnsupported': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when the recognition service does not support the current language',
  },
  'voice.error.micDenied': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when microphone permission was denied',
  },
  'voice.error.micPage': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when the microphone is unavailable on the current page (HTTPS or localhost required)',
  },
  'voice.error.noMic': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when no microphone device was found',
  },
  'voice.error.notConfigured': {
    params: {},
    surface: 'error',
    context: 'Composer voice error pointing at the voice input settings when no voice model is configured',
  },
  'voice.error.network': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when the speech service request failed at the network level',
  },
  'voice.error.recognitionFailed': {
    params: {},
    surface: 'error',
    context: 'Generic composer voice error when recognition failed without a more specific cause',
  },
  'voice.error.streamFallback': {
    params: { reason: 'string' },
    surface: 'error',
    context: 'Composer voice error when streaming transcription failed mid-stream and the hook switched to the fallback engine; reason carries the endpoint error detail',
  },
  'voice.error.streamNotStarted': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when the voice model did not start streaming (OpenAI Realtime-compatible endpoint required) and the fallback engine took over',
  },
  'voice.error.summonFailed': {
    params: {},
    surface: 'error',
    context: 'Composer voice error when the Windows voice-typing panel could not be summoned',
  },
  'voice.error.transcribeFailed': {
    params: { detail: 'string' },
    surface: 'error',
    context: 'Composer voice error carrying the batch transcription failure detail',
  },
});
