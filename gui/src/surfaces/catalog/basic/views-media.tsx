import { AudioPlayerApi, IconApi, ImageApi, TextApi, VideoApi } from '@a2ui/web_core/v1_0';
import { Circle, Check, Info, Star, TriangleAlert, X } from 'lucide-react';
import type { Components } from 'react-markdown';
import { MarkdownCached, MdImage, mdComponentsPlain } from '../../../pages/chat/md-render';
import { msg } from '../../../i18n';
import { basicImpl, isHttpUrl, weightStyle, type BasicProps } from './helpers';

const ICONS: Record<string, typeof Circle> = {
  check: Check,
  close: X,
  error: TriangleAlert,
  info: Info,
  star: Star,
  warning: TriangleAlert,
};

function stringOf(props: BasicProps, key: string): string {
  const value = props[key];
  return typeof value === 'string' ? value : '';
}

export const SUNSHINE_MEDIA_COMPONENTS = [
  basicImpl(TextApi, ({ props }) => (
    <div
      className={`sx-a2ui-text sx-a2ui-text-${props.variant === 'caption' ? 'caption' : 'body'}`}
      style={weightStyle(props.weight)}
    >
      <MarkdownCached md={stringOf(props, 'text')} components={mdComponentsPlain as unknown as Components} />
    </div>
  )),
  basicImpl(ImageApi, ({ props, accessibilityRef }) => {
    const url = stringOf(props, 'url');
    const alt = stringOf(props, 'description');
    return (
      <div className="sx-a2ui-image" style={weightStyle(props.weight)}>
        <div ref={(el) => accessibilityRef?.(el)}>
          <MdImage src={url} alt={alt} />
        </div>
      </div>
    );
  }),
  basicImpl(IconApi, ({ props, accessibilityRef }) => {
    const name = stringOf(props, 'name').toLowerCase();
    const Icon = ICONS[name] ?? Circle;
    return (
      <span className="sx-a2ui-icon" style={weightStyle(props.weight)} ref={(el) => accessibilityRef?.(el)} aria-label={name || msg('surfaces.media.icon')}>
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
      </span>
    );
  }),
  basicImpl(VideoApi, ({ props, accessibilityRef }) => {
    const url = stringOf(props, 'url');
    const poster = stringOf(props, 'posterUrl');
    if (!isHttpUrl(url)) {
      return <div className="sx-a2ui-media-error" role="alert">{msg('surfaces.media.unsupportedUrl')}</div>;
    }
    return (
      <div className="sx-a2ui-video" style={weightStyle(props.weight)}>
        <video ref={(el) => accessibilityRef?.(el)} controls src={url} poster={isHttpUrl(poster) ? poster : undefined} />
      </div>
    );
  }),
  basicImpl(AudioPlayerApi, ({ props, accessibilityRef }) => {
    const url = stringOf(props, 'url');
    if (!isHttpUrl(url)) {
      return <div className="sx-a2ui-media-error" role="alert">{msg('surfaces.media.unsupportedUrl')}</div>;
    }
    return (
      <div className="sx-a2ui-audio" style={weightStyle(props.weight)}>
        <audio ref={(el) => accessibilityRef?.(el)} controls src={url} aria-label={stringOf(props, 'description')} />
      </div>
    );
  }),
];
