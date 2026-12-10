import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { getErrorMessage } from '../../api/client';
import type { components } from '../../api/generated/contracts';
import { palDefenderGMWorldApi as api } from '../../api/paldefenderGMWorld';
import { useI18n } from '../../i18n';
import { useServerStore } from '../../store/useServerStore';
import { useDialogs } from '../ui/useDialogs';

type SettingOperation = components['schemas']['PalDefenderGMRuntimeSetting']['operation'];
type MessageMode = components['schemas']['PalDefenderGMWorldMessage']['mode'];
type Transport = NonNullable<components['schemas']['PalDefenderGMIPBan']['transport']>;

const fieldClass = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const buttonClass = 'rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const labelClass = 'mb-1 block text-xs font-semibold text-slate-700';

function Section({ name, children }: { name: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
    <h2 className="font-semibold text-slate-900">{name}</h2>
    {children}
  </section>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className={labelClass}>{label}</span>{children}</label>;
}

export function WorldOperations() {
  const { locale } = useI18n();
  const say = (en: string, zh: string) => locale === 'en-US' ? en : zh;
  const { session } = useServerStore();
  const { confirm } = useDialogs();
  const playerWrite = session?.permissions.includes('players:write');
  const securityWrite = session?.permissions.includes('security:write');
  const [summonKind, setSummonKind] = useState<'pal' | 'npc'>('pal');
  const [baseId, setBaseId] = useState('');
  const [scan, setScan] = useState<{ output: string }>();
  const [operation, setOperation] = useState<SettingOperation>('get');
  const [transport, setTransport] = useState<Transport>('rest');
  const [mode, setMode] = useState<MessageMode>('GuildChat');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ text: string; error?: boolean }>();
  const busy = useRef(false);

  const run = async (action: () => Promise<unknown>, confirmAction?: () => Promise<boolean>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      if (confirmAction && !await confirmAction()) return;
      setResult(undefined);
      const response = await action();
      setResult({ text: JSON.stringify(response, null, 2) ?? '' });
    } catch (error) {
      setResult({ text: getErrorMessage(error), error: true });
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  const submit = (action: (data: FormData) => void) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    action(new FormData(event.currentTarget));
  };
  const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();
  const ask = (title: string, value: string, phrase?: string) => () =>
    confirm({ title, message: <code>{value}</code>, confirmationPhrase: phrase });

  if (!playerWrite && !securityWrite) {
    return <p className="p-4 text-sm">{say('World operations require player or security write permission.', '世界管理需要玩家或安全写入权限。')}</p>;
  }

  return <div className="space-y-4">
    <div className="grid gap-4 lg:grid-cols-2">
      {playerWrite && <>
        <Section name={say('Summon at world coordinates', '按世界坐标召唤')}>
          <form className="space-y-3" onSubmit={submit((data) => {
            const id = text(data, 'character');
            const coordinates = { X: Number(text(data, 'X')), Y: Number(text(data, 'Y')), Z: Number(text(data, 'Z')) };
            const value = text(data, 'level');
            const level = value ? { Level: Number(value) } : {};
            const transport = text(data, 'summonTransport') === 'rcon' ? 'rcon' : 'rest';
            void run(() => summonKind === 'pal'
              ? api.summonPal({ PalID: id, ...coordinates, ...level }, transport)
              : api.summonNPC({ NPCID: id, ...coordinates, ...level }, transport));
          })}>
            <Field label={say('Character type', '角色类型')}>
              <select className={fieldClass} value={summonKind} onChange={(event) => setSummonKind(event.target.value === 'pal' ? 'pal' : 'npc')}>
                <option value="pal">{say('Pal', '帕鲁')}</option>
                <option value="npc">NPC</option>
              </select>
            </Field>
            <Field label={summonKind === 'pal' ? say('Pal ID', '帕鲁 ID') : 'NPC ID'}>
              <input className={fieldClass} name="character" required maxLength={128} />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              {(['X', 'Y', 'Z'] as const).map((axis) => <Field key={axis} label={axis}>
                <input className={fieldClass} name={axis} type="number" step="any" min={-10000000} max={10000000} required />
              </Field>)}
            </div>
            <Field label={say('Level (optional)', '等级（可选）')}>
              <input className={fieldClass} name="level" type="number" min={1} max={255} />
            </Field>
            <Field label={say('Summon transport', '召唤连接方式')}>
              <select className={fieldClass} name="summonTransport">
                <option value="rest">REST</option>
                <option value="rcon">RCON</option>
              </select>
            </Field>
            <button className={buttonClass} disabled={pending}>{say('Summon', '召唤')}</button>
          </form>
        </Section>

        <Section name={say('Base maintenance', '基地维护')}>
          <button type="button" className={buttonClass} disabled={pending} onClick={() => void run(async () => {
            const response = await api.unusedBases();
            setScan(response);
            return response;
          })}>{say('Scan for unused bases', '扫描废弃基地')}</button>
          {scan && <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{scan.output}</pre>}
          <form className="space-y-3" onSubmit={submit((data) => {
            const id = baseId.trim();
            const transport = text(data, 'baseTransport') === 'rcon' ? 'rcon' : 'rest';
            if (id) void run(() => api.deleteBase(id, transport), ask(say('Permanently delete this base?', '永久删除此基地？'), id, id));
          })}>
            <Field label={say('Base UUID', '基地 UUID')}>
              <input className={fieldClass} value={baseId} onChange={(event) => setBaseId(event.target.value)} required maxLength={36} />
            </Field>
            <Field label={say('Base deletion transport', '基地删除连接方式')}>
              <select className={fieldClass} name="baseTransport">
                <option value="rest">REST</option>
                <option value="rcon">RCON</option>
              </select>
            </Field>
            <button className={`${buttonClass} text-red-700`} disabled={pending || !baseId.trim()}>{say('Delete exact base', '按 UUID 删除基地')}</button>
          </form>
        </Section>

        <Section name={say('Guild administration', '公会管理')}>
          <form className="space-y-3" onSubmit={submit((data) => { void run(() => api.guild(text(data, 'guild'))); })}>
            <Field label={say('Guild UUID', '公会 UUID')}>
              <input className={fieldClass} name="guild" required maxLength={36} />
            </Field>
            <button className={buttonClass} disabled={pending}>{say('Load live guild details', '加载实时公会详情')}</button>
          </form>
          <form className="space-y-3" onSubmit={submit((data) => {
            const player = text(data, 'leader');
            void run(() => api.setGuildLeader(player), ask(say('Make this player leader of their current guild?', '将此玩家设为其所在公会的会长？'), player));
          })}>
            <Field label={say('New leader player ID', '新会长玩家 ID')}>
              <input className={fieldClass} name="leader" required maxLength={128} />
            </Field>
            <button className={buttonClass} disabled={pending}>{say('Transfer guild leadership', '转移会长')}</button>
          </form>
        </Section>

        <Section name={say('Guild messages and alerts', '公会消息和警报')}>
          <form className="space-y-3" onSubmit={submit((data) => {
            const message = text(data, 'message');
            const playerId = text(data, 'player');
            const confirmation = mode === 'Alert' ? ask(say('Send an alert to everyone?', '向所有玩家发送警报？'), message) : undefined;
            void run(() => api.message({ mode, message, ...(mode !== 'Alert' && { player_id: playerId }) }), confirmation);
          })}>
            <Field label={say('Delivery mode', '发送方式')}>
              <select className={fieldClass} value={mode} onChange={(event) => setMode(event.target.value as MessageMode)}>
                <option value="GuildChat">{say('Guild chat', '公会聊天')}</option>
                <option value="Alert">{say('Server-wide alert', '全服警报')}</option>
                <option value="Important">{say('Important player notification', '玩家重要通知')}</option>
              </select>
            </Field>
            {mode !== 'Alert' && <Field label={mode === 'GuildChat' ? say('Guild member player ID', '公会成员玩家 ID') : say('Player ID', '玩家 ID')}>
              <input className={fieldClass} name="player" required maxLength={128} />
            </Field>}
            <Field label={say('Message', '消息')}>
              <textarea className={fieldClass} name="message" required maxLength={4096} />
            </Field>
            <button className={buttonClass} disabled={pending}>{say('Send message', '发送消息')}</button>
          </form>
        </Section>
      </>}

      {securityWrite && <>
        <Section name={say('Runtime settings', '运行时设置')}>
          <form className="space-y-3" onSubmit={submit((data) => {
            const name = text(data, 'setting');
            const value = operation === 'get' ? undefined : Number(text(data, 'value'));
            void run(() => api.setting({ name, operation, value }));
          })}>
            <Field label={say('Setting name', '设置名称')}>
              <input className={fieldClass} name="setting" placeholder="ExpRate" required pattern="[A-Za-z][A-Za-z0-9_]{0,95}" />
            </Field>
            <Field label={say('Operation', '操作')}>
              <select className={fieldClass} value={operation} onChange={(event) => setOperation(event.target.value as SettingOperation)}>
                <option value="get">{say('Get', '读取')}</option>
                <option value="set">{say('Set', '设置')}</option>
                <option value="add">{say('Add', '增加')}</option>
                <option value="sub">{say('Subtract', '减少')}</option>
              </select>
            </Field>
            {operation !== 'get' && <Field label={say('Value', '值')}>
              <input className={fieldClass} name="value" type="number" step="any" min={-1000000000} max={1000000000} required />
            </Field>}
            <button className={buttonClass} disabled={pending}>{say('Run setting operation', '执行设置操作')}</button>
          </form>
        </Section>

        <Section name={say('IP bans', 'IP 封禁')}>
          <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const ip = text(data, 'ip');
            const reason = text(data, 'reason');
            const unban = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'unban';
            const title = unban ? say('Unban this IP?', '解除此 IP 的封禁？') : say('Ban this IP?', '封禁此 IP？');
            void run(() => api.ipBan({ ip, transport, ...(reason && { reason }) }, unban), ask(title, ip));
          }}>
            <Field label={say('IP address', 'IP 地址')}>
              <input className={fieldClass} name="ip" required maxLength={45} />
            </Field>
            <Field label={say('Transport', '连接方式')}>
              <select className={fieldClass} value={transport} onChange={(event) => setTransport(event.target.value as Transport)}>
                <option value="rest">REST</option>
                <option value="rcon">RCON</option>
              </select>
            </Field>
            {transport === 'rest' && <Field label={say('Reason (optional)', '原因（可选）')}>
              <input className={fieldClass} name="reason" maxLength={1024} />
            </Field>}
            <div className="flex flex-wrap gap-2">
              <button className={buttonClass} value="ban" disabled={pending}>{say('Ban IP', '封禁 IP')}</button>
              <button className={buttonClass} value="unban" disabled={pending}>{say('Unban IP', '解封 IP')}</button>
            </div>
          </form>
        </Section>
      </>}
    </div>

    <div aria-live="polite">
      {pending && <p className="text-sm">{say('Operation pending…', '操作进行中…')}</p>}
      {result && <pre role={result.error ? 'alert' : undefined} className="max-h-96 overflow-auto whitespace-pre-wrap rounded-xl border p-4 text-sm">{result.text}</pre>}
    </div>
  </div>;
}
