'use client';

import type { CinemaParticipant } from '@platform/shared';
import { Mic, MicOff, Users, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { CinemaVoice } from '@/lib/cinema-voice';
import { AccountAvatar } from './account-avatar';

export function CinemaMembers({ participants, viewerId, connected, voice }: {
  participants: CinemaParticipant[]; viewerId?: string; connected: boolean; voice: CinemaVoice;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [control, setControl] = useState<{ userId: string; kind: 'input' | 'output' }>();
  const [input, setInput] = useState(100);
  const [output, setOutput] = useState(100);
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  const users = new Map<string, CinemaParticipant>();
  for (const item of participants) if (item.microphone || !users.has(item.userId)) users.set(item.userId, item);
  const members = [...users.values()].sort((a, b) => Number(b.userId === viewerId) - Number(a.userId === viewerId) || a.displayName.localeCompare(b.displayName, 'zh-CN'));
  const shown = open && connected;

  useEffect(() => {
    if (!shown) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [shown]);

  function toggle(userId: string, kind: 'input' | 'output') {
    setControl((previous) => previous?.userId === userId && previous.kind === kind ? undefined : { userId, kind });
  }

  return <div className="cinema-members" ref={root} onKeyDown={(event) => {
    if (event.key === 'Escape' && shown) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button className="button button-subtle" type="button" ref={trigger} disabled={!connected} aria-expanded={shown}
      aria-controls={shown ? id : undefined} onClick={() => setOpen(!shown)}>
      <Users size={15} aria-hidden="true" /> 当前用户（{members.length}）
    </button>
    {shown && <ul className="cinema-member-list" id={id} aria-label="当前影院用户">
      {members.map((member) => {
        const isSelf = member.userId === viewerId;
        const level = isSelf ? output : (volumes[member.userId] ?? 100);
        const selected = control?.userId === member.userId ? control.kind : undefined;
        const micLabel = isSelf ? '我的麦克风输入音量' : `${member.displayName}的麦克风${member.microphone ? '已开启' : '已关闭'}`;
        const outputLabel = isSelf ? '我的语音输出总音量' : `我听到的${member.displayName}的音量`;
        const MicIcon = member.microphone ? Mic : MicOff;
        const SpeakerIcon = level === 0 ? VolumeX : Volume2;
        return <li key={member.userId}>
          <div className="cinema-member-row">
            <AccountAvatar className="cinema-friend-avatar" name={member.displayName} src={member.avatarUrl} />
            <span className="cinema-member-name" title={member.displayName}>{member.displayName}{isSelf && <small>（我）</small>}</span>
            {isSelf ? <button className="cinema-icon" type="button" aria-label={micLabel} title={micLabel} aria-expanded={selected === 'input'}
              onClick={() => toggle(member.userId, 'input')}><MicIcon size={17} /></button>
              : <span className="cinema-icon cinema-mic-status" role="img" aria-label={micLabel} title={micLabel}><MicIcon size={17} /></span>}
            <button className="cinema-icon" type="button" aria-label={outputLabel} title={outputLabel} aria-expanded={selected === 'output'}
              onClick={() => toggle(member.userId, 'output')}><SpeakerIcon size={17} /></button>
          </div>
          {selected && <label className="cinema-volume">{selected === 'input' ? micLabel : outputLabel}
            <input type="range" min={0} max={100} value={selected === 'input' ? input : level} onChange={(event) => {
              const value = Number(event.target.value);
              if (selected === 'input') { setInput(value); voice.changeVolume('input', value); }
              else if (isSelf) { setOutput(value); voice.changeVolume('output', value); }
              else { setVolumes((current) => ({ ...current, [member.userId]: value })); voice.changeVolume('output', value, member.userId); }
            }} />
          </label>}
        </li>;
      })}
    </ul>}
  </div>;
}
