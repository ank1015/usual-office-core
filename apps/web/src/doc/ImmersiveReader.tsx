import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';

import { lineBounds } from './dom.ts';
import { type DocIndex, lengthOf, type Styles, styleOf } from './model.ts';
import { Piece } from './Piece.tsx';
import { useReadAloud } from './useReadAloud.ts';
import { person, ReviewAppearance } from './review/appearance.ts';
import { focusedLines, LINE_FOCUS, type LineFocus } from './reader.ts';

const FONTS = {
  Calibri: 'Calibri, Carlito, sans-serif',
  Sitka: '"Sitka Text", Sitka, Georgia, serif',
  'Comic Sans': '"Comic Sans MS", "Comic Sans", cursive',
};
const THEMES = {
  White: ['#ffffff', '#242424'],
  Sepia: ['#fbf2d6', '#302820'],
  Yellow: ['#fff7bc', '#2c2815'],
  Green: ['#e0f3e0', '#1f3022'],
  Blue: ['#dfedfc', '#172d47'],
  Dark: ['#202124', '#f5f5f5'],
};

type Line = { top: number; bottom: number };

export function ImmersiveReader({
  index,
  styles,
  close,
}: {
  index: DocIndex;
  styles: Styles;
  close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(150);
  const [spacing, setSpacing] = useState(false);
  const [font, setFont] = useState<keyof typeof FONTS>('Calibri');
  const [theme, setTheme] = useState<keyof typeof THEMES>('White');
  const text = index.paragraphs
    .map(
      (paragraph) =>
        paragraph.runs
          ?.filter((run) => !run.deleted && !run.object)
          .map((run) => run.text)
          .join('') ?? '',
    )
    .join('\n');
  const speech = useReadAloud(text);
  const [background, foreground] = THEMES[theme];
  const [focus, setFocus] = useState<LineFocus>('off');
  const [lines, setLines] = useState<Line[]>([]);
  const [start, setStart] = useState(0);
  const scale = size / 100;
  const shown = focusedLines(start, lines.length, LINE_FOCUS[focus]);
  const first = lines[shown.start];
  const last = lines[shown.end - 1];

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    exit.current?.focus();
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => {
    const area = scroll.current;
    const content = article.current;
    if (area === null || content === null || focus === 'off' || index.paragraphs.length === 0)
      return;

    function measure() {
      if (area === null || content === null) return;
      const top = area.getBoundingClientRect().top - area.scrollTop;
      const next: Line[] = [];
      for (const piece of content.querySelectorAll<HTMLElement>('p')) {
        const bounds = lineBounds(piece, scale);
        for (let i = 1; i < bounds.length; i++) {
          next.push({ top: (bounds[i - 1] ?? 0) - top, bottom: (bounds[i] ?? 0) - top });
        }
      }
      setLines(next);
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(area);
    return () => observer.disconnect();
  }, [index, scale, focus]);

  useLayoutEffect(() => {
    const area = scroll.current;
    if (area === null || focus === 'off' || first === undefined || last === undefined) return;
    if (first.top < area.scrollTop) area.scrollTop = first.top;
    if (last.bottom > area.scrollTop + area.clientHeight) {
      area.scrollTop = Math.max(first.top, last.bottom - area.clientHeight);
    }
  }, [focus, first, last]);

  function dismiss() {
    modal.current?.close();
    close();
  }

  return (
    <dialog
      ref={modal}
      className="doc-reader"
      aria-label="Immersive Reader"
      style={
        {
          '--reader-font': FONTS[font],
          '--reader-background': background,
          '--reader-foreground': foreground,
        } as CSSProperties
      }
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onKeyDown={(e) => {
        if (
          focus === 'off' ||
          e.target instanceof HTMLSelectElement ||
          e.target instanceof HTMLInputElement
        )
          return;
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        setStart(
          focusedLines(
            shown.start + (e.key === 'ArrowDown' ? 1 : -1),
            lines.length,
            LINE_FOCUS[focus],
          ).start,
        );
      }}
    >
      <header className="doc-reader-tools">
        <button type="button" ref={exit} onClick={dismiss}>
          Exit Immersive Reader
        </button>
        <div role="group" aria-label="Text Size">
          <label htmlFor="reader-text-size">Text Size</label>
          <button
            type="button"
            aria-label="Decrease Text Size"
            disabled={size === 125}
            onClick={() => setSize(size - 25)}
          >
            A−
          </button>
          <input
            id="reader-text-size"
            type="range"
            min={125}
            max={300}
            step={25}
            value={size}
            onChange={(event) => setSize(Number(event.currentTarget.value))}
          />
          <button
            type="button"
            aria-label="Increase Text Size"
            disabled={size === 300}
            onClick={() => setSize(size + 25)}
          >
            A+
          </button>
        </div>
        <label>
          <input
            type="checkbox"
            checked={spacing}
            onChange={(event) => setSpacing(event.currentTarget.checked)}
          />
          Increase Spacing
        </label>
        <label>
          Font
          <select
            value={font}
            onChange={(event) => setFont(event.currentTarget.value as keyof typeof FONTS)}
          >
            {Object.keys(FONTS).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Theme
          <select
            value={theme}
            onChange={(event) => setTheme(event.currentTarget.value as keyof typeof THEMES)}
          >
            {Object.keys(THEMES).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Line Focus
          <select
            value={focus}
            onChange={(e) => {
              const next = e.currentTarget.value as LineFocus;
              setFocus(next);
              if (focus === 'off') setStart(0);
              scroll.current?.focus({ preventScroll: true });
            }}
          >
            <option value="off">Off</option>
            <option value="one">One line</option>
            <option value="three">Three lines</option>
            <option value="five">Five lines</option>
          </select>
        </label>
        {focus !== 'off' && lines.length > 0 ? (
          <span role="status" aria-label="Focused lines">
            {shown.end - shown.start === 1
              ? `Line ${shown.end}`
              : `Lines ${shown.start + 1} to ${shown.end}`}{' '}
            of {lines.length}
          </span>
        ) : null}
      </header>
      <div
        ref={scroll}
        className="doc-reader-scroll"
        role="region"
        aria-label="Reading area"
        tabIndex={0}
      >
        <div
          ref={article}
          className="doc-reader-text"
          data-spacing={spacing || undefined}
          style={{ zoom: scale }}
        >
          <ReviewAppearance value={{ markup: 'No Markup', textMarkup: 'No Markup', person }}>
            {text.trim() ||
            index.paragraphs.some((paragraph) => paragraph.runs?.some((run) => run.object)) ? (
              index.paragraphs.map((paragraph) => (
                <Piece
                  key={paragraph.id}
                  paragraph={paragraph}
                  json={JSON.stringify(paragraph)}
                  style={styleOf(styles, paragraph)}
                  from={0}
                  to={lengthOf(paragraph)}
                  first
                  last
                  margin={0}
                />
              ))
            ) : (
              <p>Sorry, we could not find any text on this page.</p>
            )}
          </ReviewAppearance>
        </div>
        {focus !== 'off' && first !== undefined && last !== undefined ? (
          <div
            className="doc-reader-spotlight"
            aria-hidden="true"
            style={{ top: first.top, height: last.bottom - first.top }}
          />
        ) : null}
      </div>
      <footer className="doc-reader-tools doc-reader-voice" aria-label="Read Aloud">
        <button type="button" disabled={!speech.available} onClick={speech.toggle}>
          {speech.playback === 'playing' ? 'Pause' : 'Play'}
        </button>
        <label>
          Voice speed
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={speech.rate}
            aria-valuetext={`${speech.rate} times`}
            disabled={!speech.hasLocalVoice}
            onChange={(event) => speech.setRate(Number(event.currentTarget.value))}
          />
        </label>
        <label>
          Voice
          <select
            value={speech.voice?.voiceURI ?? ''}
            disabled={!speech.hasLocalVoice}
            onChange={(event) => speech.setVoice(event.currentTarget.value)}
          >
            {!speech.hasLocalVoice && <option value="">No local voices available</option>}
            {speech.voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name}
              </option>
            ))}
          </select>
        </label>
        {speech.error && <span role="alert">{speech.error}</span>}
      </footer>
    </dialog>
  );
}
