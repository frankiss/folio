import { EditorState, Compartment, RangeSetBuilder } from '@codemirror/state';
import { EditorView, keymap, ViewPlugin, Decoration, placeholder, MatchDecorator } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { search, searchKeymap, openSearchPanel } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';

const hl = HighlightStyle.define([
  { tag: t.heading1, fontWeight: '700', fontSize: '1.3em', color: 'var(--heading)' },
  { tag: t.heading2, fontWeight: '700', fontSize: '1.15em', color: 'var(--heading)' },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: '700', color: 'var(--heading)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--muted)' },
  { tag: t.link, color: 'var(--accent)' },
  { tag: t.url, color: 'var(--muted)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: 'var(--markup)' },
  { tag: t.monospace, fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace', fontSize: '.88em', color: 'var(--code)' },
  { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: t.list, color: 'inherit' },
  { tag: t.comment, color: 'var(--comment)', fontStyle: 'italic' },
]);

const phrasesES = {
  'Find': 'Buscar', 'Replace': 'Reemplazar', 'next': 'siguiente', 'previous': 'anterior', 'all': 'todos',
  'match case': 'Aa', 'regexp': 'regex', 'by word': 'palabra', 'replace': 'reemplazar',
  'replace all': 'reemplazar todo', 'close': 'cerrar', 'Go to line': 'Ir a línea', 'go': 'ir',
};

// ── Modo foco: atenúa todo excepto el párrafo actual
const dimLine = Decoration.line({ class: 'cm-dim' });
const focusPlugin = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = this.build(v); }
  update(u) { if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = this.build(u.view); }
  build(view) {
    const { doc } = view.state;
    const line = doc.lineAt(view.state.selection.main.head);
    let a = line.number, b = line.number;
    if (line.text.trim()) {
      while (a > 1 && doc.line(a - 1).text.trim()) a--;
      while (b < doc.lines && doc.line(b + 1).text.trim()) b++;
    }
    const bld = new RangeSetBuilder();
    let last = 0;
    for (const { from, to } of view.visibleRanges) {
      for (let l = Math.max(doc.lineAt(from).number, last + 1); l <= doc.lineAt(to).number; l++) {
        if (l < a || l > b) { const ln = doc.line(l); bld.add(ln.from, ln.from, dimLine); }
        last = l;
      }
    }
    return bld.finish();
  }
}, { decorations: v => v.decorations });

// ── Máquina de escribir: la línea activa siempre centrada
const typewriter = [
  EditorView.updateListener.of(u => {
    if (!(u.docChanged || u.selectionSet)) return;
    if (u.transactions.some(tr => tr.isUserEvent('select.pointer'))) return;
    const v = u.view;
    requestAnimationFrame(() => v.dispatch({ effects: EditorView.scrollIntoView(v.state.selection.main.head, { y: 'center' }) }));
  }),
  EditorView.theme({ '.cm-content': { paddingTop: '38vh', paddingBottom: '50vh' } }),
];

// ── Comentarios %%…%% (no se exportan ni cuentan como palabras)
const commentDeco = new MatchDecorator({ regexp: /%%[^\n]*?%%/g, decoration: Decoration.mark({ class: 'cm-comment' }) });
const commentPlugin = ViewPlugin.fromClass(class {
  constructor(v) { this.decorations = commentDeco.createDeco(v); }
  update(u) { this.decorations = commentDeco.updateDeco(u, this.decorations); }
}, { decorations: v => v.decorations });

const QUOTES = { es: ['«', '»'], de: ['„', '“'], en: ['“', '”'] };

export function createEditor(parent, { onChange, onSelection }) {
  const focusC = new Compartment(), twC = new Compartment(), attrC = new Compartment();
  const cfg = { focus: false, typewriter: false, lang: 'es', smart: true };
  const states = new Map();
  let currentKey = null, silent = false;

  // ── Tipografía automática: comillas, apóstrofo, raya y puntos suspensivos
  const smartInput = EditorView.inputHandler.of((view, from, to, text) => {
    if (!cfg.smart || text.length !== 1 || from !== to) return false;
    const line = view.state.doc.lineAt(from), before = view.state.sliceDoc(line.from, from), prev = before.slice(-1);
    if (/^\s*(```|~~~)/.test(line.text) || (before.split('`').length % 2 === 0)) return false; // código
    let ins = null, start = from;
    if (text === '"') { const [o, c] = QUOTES[cfg.lang] || QUOTES.es; ins = (!prev || /[\s(\[{«„“—–\-]/.test(prev)) ? o : c; }
    else if (text === "'" && /\p{L}/u.test(prev)) ins = '’';
    else if (text === '-' && prev === '-' && !/^\s*-$/.test(before) && before.slice(-2, -1) !== '-' && !before.includes('|')) { ins = '—'; start = from - 1; }
    else if (text === '.' && before.endsWith('..') && !before.endsWith('...')) { ins = '…'; start = from - 2; }
    if (ins == null) return false;
    view.dispatch({ changes: { from: start, to, insert: ins }, selection: { anchor: start + ins.length }, userEvent: 'input.type' });
    return true;
  });
  const toggleComment = view => {
    const s = view.state.selection.main, sel = view.state.sliceDoc(s.from, s.to);
    if (s.empty) view.dispatch({ changes: { from: s.from, insert: '%%  %%' }, selection: { anchor: s.from + 3 } });
    else view.dispatch({ changes: { from: s.from, to: s.to, insert: `%% ${sel} %%` }, selection: { anchor: s.from, head: s.from + sel.length + 6 } });
    view.focus(); return true;
  };
  const attrs = () => EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', lang: cfg.lang });
  const extensions = () => [
    history(),
    keymap.of([{ key: 'Mod-Shift-k', run: toggleComment }, ...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    smartInput,
    commentPlugin,
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(hl),
    search({ top: true }),
    EditorView.lineWrapping,
    EditorState.phrases.of(phrasesES),
    placeholder('Empieza a escribir…'),
    focusC.of(cfg.focus ? focusPlugin : []),
    twC.of(cfg.typewriter ? typewriter : []),
    attrC.of(attrs()),
    EditorView.updateListener.of(u => {
      if (u.docChanged && !silent) onChange(u.state.doc.toString());
      if (u.selectionSet || u.docChanged) onSelection?.(u.state);
    }),
  ];

  const view = new EditorView({ parent, state: EditorState.create({ doc: '', extensions: extensions() }) });

  const reconfigure = () => view.dispatch({ effects: [
    focusC.reconfigure(cfg.focus ? focusPlugin : []),
    twC.reconfigure(cfg.typewriter ? typewriter : []),
    attrC.reconfigure(attrs()),
  ] });

  return {
    view,
    get key() { return currentKey; },
    open(key, text) {
      if (currentKey) states.set(currentKey, view.state);
      currentKey = key;
      const cached = states.get(key);
      const st = cached && cached.doc.toString() === text ? cached : EditorState.create({ doc: text, extensions: extensions() });
      view.setState(st);
      reconfigure();
      view.scrollDOM.scrollTop = 0;
      onSelection?.(view.state);
    },
    close() { if (currentKey) states.set(currentKey, view.state); currentKey = null; view.setState(EditorState.create({ doc: '', extensions: extensions() })); },
    rekey(oldK, newK) { const s = states.get(oldK); if (s) { states.delete(oldK); states.set(newK, s); } if (currentKey === oldK) currentKey = newK; },
    forget(key) { states.delete(key); },
    text: () => view.state.doc.toString(),
    // reemplazo externo (versión remota / restauración); emit=false no marca la hoja como modificada
    replace(text, emit = true) {
      if (text === view.state.doc.toString()) return;
      const head = Math.min(view.state.selection.main.head, text.length);
      silent = !emit;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: head } });
      silent = false;
    },
    select(from, to) {
      view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
      view.focus();
    },
    selectionText() { const s = view.state.selection.main; return view.state.sliceDoc(s.from, s.to); },
    set(opts) { Object.assign(cfg, opts); reconfigure(); },
    focus() { view.focus(); },
    find() { openSearchPanel(view); },
    comment() { toggleComment(view); },
    head() { return view.state.selection.main.head; },
    lineStarts() { const out = []; for (let i = 1; i <= view.state.doc.lines; i++) out.push(view.state.doc.line(i).from); return out; },
  };
}
