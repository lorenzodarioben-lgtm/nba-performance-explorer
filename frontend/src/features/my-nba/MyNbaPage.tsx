import { useState } from 'react';
import { Link } from 'react-router';
import {
  MAX_RESEARCH_JSON_CHARS,
  type ResearchBookmark,
} from '@nba-performance-explorer/contracts';

import { ResearchShell } from '../research/ResearchShell';
import styles from '../research/research.module.css';
import { mergeResearch, parseResearchJson, researchRepository } from './local-research';
import { MotionSettingPanel } from './MotionSettingPanel';
import { RecentHistoryPanel } from './RecentHistoryPanel';
import { SavedResearchBoard } from './SavedResearchBoard';
import { recentHistoryRepository } from './recent-history';

export function MyNbaPage() {
  const [store, setStore] = useState(() => researchRepository.load());
  const [message, setMessage] = useState('');
  const [importText, setImportText] = useState('');
  const [exportText, setExportText] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [recentReset, setRecentReset] = useState(0);
  return (
    <ResearchShell title="My NBA">
      <p>
        Favorites and named research links stay on this device. No accounts or cloud
        sync. Optional recent research history is off by default. Export your bookmark
        JSON before changing browsers or clearing storage.
      </p>
      <section className="story-promo" aria-labelledby="story-promo">
        <h2 id="story-promo">Statistical stories</h2>
        <p>
          Turn saved analyses into a written research story: your notes between live
          charts from the film room, comparison studio, similarity finder, workbench and
          Shot Studio, ready to read, print or share.
        </p>
        <Link className="btn btn--sm" to="/my-nba/stories">
          Open your stories
        </Link>
      </section>
      <MotionSettingPanel />
      {store.warning && <p role="status">{store.warning}</p>}
      {message && <p role="status">{message}</p>}
      <h2>Save a favorite or research link</h2>
      <form
        className={styles.controls}
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          try {
            const result = researchRepository.add({
              kind: String(form.get('kind')) as ResearchBookmark['kind'],
              label: String(form.get('label')),
              path: String(form.get('path')),
              createdAt: new Date().toISOString(),
            });
            setStore(result);
            setMessage('Research link saved.');
            e.currentTarget.reset();
          } catch {
            setMessage(
              'Unable to save. Use a valid internal route, a label and at most 100 bookmarks.',
            );
          }
        }}
      >
        <label>
          Bookmark type
          <select name="kind">
            <option value="player">Player</option>
            <option value="team">Team</option>
            <option value="comparison">Comparison</option>
            <option value="analysis">Analysis filters</option>
            <option value="page">Page</option>
          </select>
        </label>
        <label>
          Bookmark name
          <input name="label" required maxLength={100} />
        </label>
        <label>
          Internal research path
          <input
            name="path"
            required
            maxLength={1500}
            placeholder="/players/201939/insights?season=2023-24"
          />
        </label>
        <button type="submit">Save bookmark</button>
      </form>
      <h2>Saved research ({store.data.bookmarks.length}/100)</h2>
      <p>Maximum 100 bookmarks and 100,000 serialized JSON characters.</p>
      <SavedResearchBoard
        data={store.data}
        onSave={(next, note) => {
          const result = researchRepository.save(next, store.data);
          setStore(result);
          setMessage(result.warning ?? note);
        }}
        onExport={(subset, name) => {
          setExportText(JSON.stringify(subset, null, 2));
          setMessage(
            `Export prepared for the “${name}” collection (${subset.bookmarks.length} items). Copy the JSON below to a file; importing it elsewhere keeps that device's research.`,
          );
        }}
      />
      <h2>Import and export</h2>
      <button
        onClick={() => {
          setExportText(JSON.stringify(store.data, null, 2));
          setMessage('Export prepared. Copy the JSON below to a file.');
        }}
      >
        Export preferences JSON
      </button>
      {exportText && (
        <label>
          Exported preferences JSON
          <textarea readOnly value={exportText} onFocus={(e) => e.target.select()} />
        </label>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const imported = parseResearchJson(importText);
            const next = mergeResearch(store.data, imported);
            const result = researchRepository.save(next, store.data, true);
            setStore(result);
            setMessage(
              result.warning ??
                'Valid JSON imported. Existing bookmarks preserved; duplicates skipped.',
            );
            setImportText('');
          } catch (error) {
            setMessage(
              error instanceof Error &&
                error.message.startsWith('Research JSON exceeds')
                ? error.message
                : 'Import rejected. Check JSON version, size, bookmark limit and safe internal links. Existing research was preserved.',
            );
          }
        }}
      >
        <label>
          Import preferences JSON
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            maxLength={MAX_RESEARCH_JSON_CHARS}
          />
        </label>
        <button type="submit">Import JSON and keep existing research</button>
      </form>
      <RecentHistoryPanel key={recentReset} />
      <h2>Clear local research</h2>
      {confirmClear ? (
        <div role="group" aria-label="Confirm clearing local research">
          <p>
            Clear every saved bookmark on this device? Export first if you want a
            backup.
          </p>
          <button
            onClick={() => {
              const result = researchRepository.clear();
              recentHistoryRepository.clear(true);
              setRecentReset((n) => n + 1);
              setStore(result);
              setConfirmClear(false);
              setImportText('');
              setExportText('');
              setMessage(result.warning ?? 'Local research cleared.');
            }}
          >
            Confirm clear all
          </button>{' '}
          <button onClick={() => setConfirmClear(false)}>Cancel clear</button>
        </div>
      ) : (
        <button onClick={() => setConfirmClear(true)}>Clear all local research</button>
      )}
    </ResearchShell>
  );
}
