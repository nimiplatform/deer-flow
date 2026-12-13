import type { NimiDeclaredAiSlot } from '@nimiplatform/app-shell';

const chineseLabels: Record<string, string> = {
  main: '对话与智能体',
  image: '图像生成',
  video: '视频生成',
  music: '音乐生成',
  speech: '语音合成',
  transcribe: '语音转写',
};

export function modelLabels(slots: readonly NimiDeclaredAiSlot[], language: string) {
  if (!language.startsWith('zh')) return slots;
  return slots.map((slot) => ({ ...slot, label: chineseLabels[slot.slotId] ?? slot.label }));
}
