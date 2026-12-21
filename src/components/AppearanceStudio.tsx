import { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Modal } from './Common';
import {
  type Appearance,
  type Theme,
  defaultAppearance,
  parseAppearance,
  themes,
  contrast,
} from '../core/appearance';
import { download } from '../core/storage';
export function AppearanceStudio({
  value,
  change,
  close,
  replay,
}: {
  value: Appearance;
  change: (a: Appearance) => void;
  close: () => void;
  replay: () => void;
}) {
  const [expert, setExpert] = useState(false);
  const [notice, setNotice] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Appearance>(k: K, v: Appearance[K]) => change({ ...value, [k]: v });
  const range = (label: string, k: keyof Appearance, min: number, max: number, step = 1) => (
    <label className="studio-range" key={k}>
      <span>
        {label}
        <output>{String(value[k])}</output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number(value[k])}
        onChange={(e) => change({ ...value, [k]: Number(e.target.value) })}
      />
    </label>
  );
  const toggle = (label: string, k: keyof Appearance) => (
    <label className="studio-toggle" key={k}>
      <span>{label}</span>
      <input
        type="checkbox"
        checked={Boolean(value[k])}
        onChange={(e) => change({ ...value, [k]: e.target.checked })}
      />
    </label>
  );
  const color = (label: string, k: 'accent' | 'customBg' | 'customPanel' | 'customText') => (
    <label className="studio-toggle">
      {label}
      <input type="color" value={value[k]} onChange={(e) => set(k, e.target.value)} />
    </label>
  );
  return (
    <Modal title="Aparência" close={close}>
      <div className="profile-tabs studio-tabs" role="group" aria-label="Opções de aparência">
        {['Básico', 'Avançado'].map((label, i) => (
          <button key={label} aria-pressed={expert === Boolean(i)} onClick={() => setExpert(Boolean(i))}>
            {label}
          </button>
        ))}
      </div>
      <div className="studio-scroll" key={expert ? 'advanced' : 'basic'}>
        <p>As mudanças são salvas automaticamente neste dispositivo.</p>
        {!expert ? (
          <>
            <h3>Tema</h3>
            <div className="theme-grid">
              {(Object.keys(themes) as Theme[]).map((t) => (
                <button
                  key={t}
                  aria-pressed={value.theme === t}
                  className={'theme-choice ' + (value.theme === t ? 'chosen' : '')}
                  onClick={() =>
                    change({ ...value, theme: t, accent: themes[t][6], customColors: false })
                  }
                >
                  <span className="swatches">
                    {[...themes[t].slice(0, 3), themes[t][6]].map((c, i) => (
                      <i key={i} style={{ background: c }} />
                    ))}
                  </span>
                  <span className="theme-caption">
                    {
                      {
                        nexus: 'Nexus',
                        amoled: 'AMOLED',
                        light: 'Claro',
                        holo: 'Esmeralda',
                        carbon: 'Carbono',
                      }[t]
                    }
                    {value.theme === t && <Check aria-hidden="true" />}
                  </span>
                </button>
              ))}
            </div>
            {color('Cor de destaque', 'accent')}
            <label className="setting-label" htmlFor="studio-profile">
              Perfil visual
            </label>
            <select
              className="field"
              id="studio-profile"
              value={value.profile}
              onChange={(e) => set('profile', e.target.value as Appearance['profile'])}
            >
              {Object.entries({
                static: 'Estático',
                performance: 'Desempenho',
                balanced: 'Equilibrado',
                premium: 'Premium',
                immersive: 'Imersivo',
              }).map(([id, label]) => (
                <option value={id} key={id}>
                  {label}
                </option>
              ))}
            </select>
            {range('Tamanho do texto (px)', 'font', 12, 22)}
            <label className="setting-label" htmlFor="studio-name">
              Apelido neste dispositivo
            </label>
            <input
              className="field"
              maxLength={48}
              id="studio-name"
              value={value.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Opcional"
            />
            <h3>Área de trabalho</h3>
            {toggle('Barra de conversas', 'sidebar')}
            {toggle('Painel do sistema em telas grandes', 'panel')}
            {toggle('Visualizações em 3D', 'scene')}
            {toggle('Núcleo 3D na tela inicial', 'homeScene')}
            <label className="setting-label" htmlFor="studio-boot">
              Animação de abertura
            </label>
            <select
              className="field"
              id="studio-boot"
              value={value.boot}
              onChange={(e) => set('boot', e.target.value as Appearance['boot'])}
            >
              <option value="full">Completa</option>
              <option value="quick">Rápida</option>
              <option value="instant">Sem animação</option>
            </select>
            {toggle('Chuva de números na abertura', 'rain')}
            <button className="secondary" onClick={replay}>
              Ver abertura
            </button>
          </>
        ) : (
          <>
            <h3>Dimensões e layout</h3>
            {range('Raio dos cantos', 'radius', 0, 24)}
            {range('Altura da linha', 'lineHeight', 1.4, 2.2, 0.05)}
            {range('Largura da barra lateral', 'sideWidth', 200, 360)}
            {range('Largura do painel do sistema', 'panelWidth', 230, 400)}
            {range('Largura das conversas', 'chatWidth', 560, 1200, 20)}
            <label className="setting-label" htmlFor="studio-density">
              Espaçamento
            </label>
            <select
              className="field"
              id="studio-density"
              value={value.density}
              onChange={(e) => set('density', e.target.value as Appearance['density'])}
            >
              {Object.entries({ compact: 'Compacto', normal: 'Normal', spacious: 'Amplo' }).map(
                ([id, label]) => (
                  <option value={id} key={id}>
                    {label}
                  </option>
                ),
              )}
            </select>
            <h3>Efeitos visuais</h3>
            {range('Brilho', 'glow', 0, 100)}
            {range('Transparência dos painéis', 'glass', 0, 70)}
            {range('Velocidade das animações', 'speed', 0.25, 2, 0.05)}
            {toggle('Partículas de fundo', 'particles')}
            {toggle('Grade de fundo', 'grid')}
            {toggle('Cores personalizadas', 'customColors')}
            {value.customColors && (
              <>
                {color('Fundo', 'customBg')}
                {color('Painel', 'customPanel')}
                {color('Texto', 'customText')}
                <p>
                  O contraste do texto é de {contrast(value.customText, value.customBg).toFixed(2)}:1
                  sobre o fundo e de {contrast(value.customText, value.customPanel).toFixed(2)}:1 sobre o
                  painel. Para texto comum, use pelo menos 4,5:1.
                </p>
              </>
            )}
            <h3>Renderização em 3D</h3>
            <select
              className="field"
              aria-label="Estilo do núcleo"
              value={value.sceneStyle}
              onChange={(e) => set('sceneStyle', e.target.value as Appearance['sceneStyle'])}
            >
              <option value="quantum">Nexus quântico</option>
              <option value="holographic">Holográfico</option>
            </select>
            {range('Pontos orbitais', 'nodes', 4, 24)}
            {range('Limite de FPS (30 ou 60 no modo imersivo)', 'fps', 20, 60)}
            {range('Escala da resolução', 'resolution', 0.5, 2, 0.25)}
            {toggle('Reduzir a qualidade se a animação travar', 'autoQuality')}
          </>
        )}
        <h3>Arquivos de tema</h3>
        <p>O arquivo exportado inclui apenas as preferências visuais.</p>
        <div className="modal-controls">
          <button
            className="secondary"
            onClick={() =>
              download('orbit-theme.json', JSON.stringify(value, null, 2), 'application/json')
            }
          >
            Exportar tema
          </button>
          <button className="secondary" onClick={() => file.current?.click()}>
            Importar tema
          </button>
          <button className="secondary" onClick={() => change(defaultAppearance())}>
            Restaurar padrões
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              if (f.size > 65536) throw Error('Arquivo muito grande');
              const data = JSON.parse(await f.text());
              if (!data || typeof data !== 'object' || Array.isArray(data) || !('theme' in data))
                throw Error('Tema inválido');
              change(parseAppearance(data));
              setNotice('Tema importado.');
            } catch {
              setNotice('Arquivo de tema inválido.');
            }
          }}
        />
        <p role="status">{notice}</p>
      </div>
    </Modal>
  );
}
