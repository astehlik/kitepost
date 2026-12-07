import type { DcClient } from '../../dc/client';
import type { Chat } from '../../dc/types';
import { t } from '../../i18n';
import { avatarLetter } from './avatar-letter';
import { blobToBase64 } from './encoding';

export const chatAvatarKey = (client: DcClient, chat: Chat) =>
  chat.type === 'self'
    ? 'self'
    : ((chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.addr : chat.grpid) ?? chat.id);

export const avatarHue = (key: string) => {
  let hash = 0;
  for (const c of key) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % 360;
};

/** The letter avatar as an image, for notifications. */
export function avatarImage(name: string, key: string): string {
  const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 96 });
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = `hsl(${avatarHue(key)} 42% 42%)`;
  ctx.arc(48, 48, 48, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = '600 48px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(avatarLetter(name), 48, 51);
  return canvas.toDataURL();
}

export const chatImage = (client: DcClient, chat: Chat) =>
  chat.type === 'single' ? client.contacts.get(chat.contact ?? '')?.avatar : chat.avatar;

/** Like core's recode_to_avatar_size(): a square of at most 512 px and 60 KB. */
export async function avatarFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(t('profile.avatarInvalid'));
  });
  const side = Math.min(bitmap.width, bitmap.height);
  for (const size of [512, 384, 256]) {
    const px = Math.min(size, side);
    const canvas = Object.assign(document.createElement('canvas'), { width: px, height: px });
    canvas
      .getContext('2d')!
      .drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, px, px);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 60_000) return `data:image/jpeg;base64,${await blobToBase64(blob)}`;
    }
  }
  throw new Error(t('profile.avatarInvalid'));
}
