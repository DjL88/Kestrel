/**
 * Add, after reopening a project: the photos that were not where they were, each said in words ("Not found"), with Find
 * moved photos (choose a folder to look in) and Hide. Anything it is not sure of is asked here, one question per photo,
 * with each possible file's place and Skip; nothing uncertain is attached without an answer. In a browser that must be
 * allowed again before it reads the project's photos, the card says so first and offers Allow (the browser's own
 * question follows), or choosing the folder again.
 */
import { useId } from 'react';
import { Icon } from './Icons';
import type { RelinkQuestion, V3FileLocation } from '../engine/locations';
import type { RelinkView } from './useRelink';
import { shownPath } from '../../core/webFileLinks';
import { T, say } from './text';

const SHOWN = 12;
const keyOf = (file: V3FileLocation) => file.path || `${file.name}|${file.size}|${file.lastModified}`;

function RelinkCandidate({ file, onUse }: { file: V3FileLocation; onUse: () => void }) {
  const id = useId();
  const button = `${id}-use`;
  const path = `${id}-path`;
  return (
    <li>
      <span id={path} className="v3-muted">{shownPath(file.path)}</span>{' '}
      <button id={button} type="button" className="v3-button v3-small" aria-labelledby={`${button} ${path}`} onClick={onUse}>
        {T.relinkUseThis}
      </button>
    </li>
  );
}

export function RelinkCard({ view, onRelink, onAllow, onAnswer, onHide, canFind = true }: {
  view: RelinkView;
  /** False where Find moved photos cannot look in a folder (a browser without folder access): the card does not offer it. */
  canFind?: boolean;
  onRelink: () => void;
  onAllow: () => void;
  onAnswer: (question: RelinkQuestion, file: V3FileLocation | null) => void;
  onHide: () => void;
}) {
  if (view.access) {
    return (
      <section className="v3-card v3-relink" aria-labelledby="v3-access-title" data-testid="v3-relink-access">
        <h3 id="v3-access-title" className="v3-section-heading">{T.accessHeading}</h3>
        <p className="v3-note"><Icon name="shield" /> <span>{T.accessLead}</span></p>
        <div className="v3-row">
          <button type="button" className="v3-button" onClick={onAllow} disabled={view.busy} data-testid="v3-relink-allow">
            <Icon name="tick" /><span>{T.accessAllow}</span>
          </button>
          <button type="button" className="v3-button v3-quiet" onClick={onHide}>{T.relinkHide}</button>
        </div>
      </section>
    );
  }
  if (!view.missing.length && !view.questions.length) return null;
  const extra = view.missing.length - SHOWN;
  return (
    <section className="v3-card v3-relink" aria-labelledby="v3-relink-title" data-testid="v3-relink">
      <h3 id="v3-relink-title" className="v3-section-heading">{T.relinkHeading} ({view.missing.length})</h3>
      <p className="v3-note"><Icon name="warning" /> <span>{view.dropped ? T.relinkLeadDropped : T.relinkLead}</span></p>
      <ul className="v3-plain-list">
        {view.missing.slice(0, SHOWN).map((file) => (
          <li key={keyOf(file)}><strong>{file.name}</strong> · <span>{T.relinkNotFound}</span>{!view.dropped && <> <span className="v3-muted">{shownPath(file.path)}</span></>}</li>
        ))}
        {extra > 0 && <li className="v3-muted">+{extra}</li>}
      </ul>
      {view.questions.map((question) => (
        <div key={keyOf(question.missing)} role="group" aria-label={question.missing.name} className="v3-confirm" data-testid="v3-relink-question">
          <p>{say(question.reason === 'time' ? 'relinkAskTime' : 'relinkAskSeveral', { name: question.missing.name })}</p>
          <ul className="v3-plain-list">
            {question.candidates.map((file) => (
              <RelinkCandidate key={file.path} file={file} onUse={() => onAnswer(question, file)} />
            ))}
          </ul>
          <button type="button" className="v3-button v3-quiet" onClick={() => onAnswer(question, null)}>{T.relinkSkip}</button>
        </div>
      ))}
      <div className="v3-row">
        {canFind && (
          <button type="button" className="v3-button" onClick={onRelink} disabled={view.busy} data-testid="v3-relink-button">
            <Icon name="folder" /><span>{T.relinkButton}</span>
          </button>
        )}
        <button type="button" className="v3-button v3-quiet" onClick={onHide}>{T.relinkHide}</button>
      </div>
    </section>
  );
}
