import { useState } from 'react';
import { getClient, type Release } from '../../lib/data';
import type { Manifest } from '../../lib/schema';
import { algorithmName, cohort, functionLabel, normalizeConfig, subset, suiteLabel, unique, type QueryValues } from '../../lib/config';
import { exclusionLabel, metrics, rankAcrossFunctions } from '../../lib/ranking';
import { friedman, omnibus, pairwiseCounts } from '../../lib/statistics';
import { AlgorithmPicker, Badge, ConfigurationPicker, FunctionPicker, MetricPicker, Notice, readMetric, ReleasePicker, Resource, Select, Share, ViewBoundary } from './Controls';
import { useLoad, useReleaseSession } from './hooks';
import { ResearchTable } from './Table';

function Analysis({ release, manifest, query, change }: {
  release: Release; manifest: Manifest; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const config = normalizeConfig(release.index, query);
  const groups = subset(config.groups.map(group => group.group_id), query, 'group');
  const selectedGroups = config.groups.filter(group => groups.includes(group.group_id));
  const candidates = cohort(manifest.models, config.population);
  const ids = subset(candidates, query, 'algorithm');
  const { metric, target } = readMetric(query, manifest.targets);
  const [independent, setIndependent] = useState(false);
  const [reference, setReference] = useState('');
  const alpha = query.get('alpha') === '0.01' ? 0.01 : query.get('alpha') === '0.1' ? 0.1 : 0.05;
  const load = useLoad(JSON.stringify([release.entry.release_id, groups, ids]), signal =>
    ids.length < 2 || !groups.length ? Promise.resolve([]) : getClient().summaries(release, selectedGroups, signal, new Set(ids)));
  return <>
    <div className="panel filters">
      <ConfigurationPicker config={config} change={values => { setIndependent(false); change(values); }} />
      <MetricPicker metric={metric} target={target} targets={manifest.targets} change={change} />
      <Select label="Significance level" value={alpha} onChange={value => change({ alpha: value })}
        options={[0.01, 0.05, 0.1].map(value => ({ value, label: String(value) }))} />
      <div className="filter-extra">
        <AlgorithmPicker ids={candidates} selected={ids} change={algorithm => { setIndependent(false); change({ algorithm }); }} />
        <FunctionPicker groups={config.groups} selected={groups} change={group => { setIndependent(false); change({ group }); }} />
      </div>
    </div>
    <div className="result-context"><Badge tone="violet">Function-level analysis</Badge><Share /></div>
    {ids.length < 2 || !groups.length ? <Notice title="Select at least two algorithms and one function block" /> :
      <Resource load={load}>{summaries => {
        const ranking = rankAcrossFunctions(selectedGroups.map((group, i) => ({ group, summary: summaries[i] })), ids, metric, target);
        const effect = friedman(ranking.used.map(block => block.ranks));
        const uniqueCases = unique(ranking.used.map(block => block.group.function_id)).length === ranking.used.length;
        const enough = ranking.used.length > 10 && ids.length > 6 && uniqueCases;
        const inference = effect && enough && independent ? omnibus(effect) : undefined;
        const baseline = ids.includes(reference) ? reference : ids[0];
        const peers = ids.filter(id => id !== baseline);
        const first = ranking.ids.indexOf(baseline);
        const pairs = peers.flatMap(peer => {
          const second = ranking.ids.indexOf(peer);
          return pairwiseCounts([baseline, peer], ranking.used.map(block => ({
            ...block, scores: [block.scores[first], block.scores[second]], ranks: [block.ranks[first], block.ranks[second]],
          }))).map(pair => ({ ...pair, id: peer }));
        });
        const context = { Release: release.entry.release_id, Manifest: release.index.manifest_id, Suite: suiteLabel(config.suite ?? ''),
          Dimension: config.dimension ?? 'N/A', Population: config.population ?? 'N/A', Metric: metrics[metric].label,
          'Included groups': ranking.used_groups.join('; '), 'Selected implementations': ids.join('; '),
          ...(metric === 'success' || metric === 'ert' ? { 'Error target': target } : {}), Alpha: alpha };
        return <>
          <section className="panel">
            <h2>Coverage and assumptions</h2>
            <p>{ranking.used.length} of {selectedGroups.length} function blocks contain complete, eligible values for all {ids.length} selected algorithms.</p>
            <p className="hint">Each block matches implementations on one function and instance. Failed, unsupported, or missing observations exclude the entire block. Shared trial seeds alone provide insufficient evidence of pairing.</p>
            {ranking.excluded.length > 0 && <details className="disclosures" open><summary>Excluded blocks · {ranking.excluded.length}</summary>
              <ul className="exclusions">{ranking.excluded.flatMap(entry => entry.missing.map(item =>
                <li key={entry.group.group_id + item.algorithm_id}>{functionLabel(entry.group)} · {algorithmName(item.algorithm_id)} · {exclusionLabel(item.reason)}</li>))}</ul>
            </details>}
          </section>
          <ResearchTable label="Average function ranks" rows={ranking.rows.map(row => ({ ...row, id: row.algorithm_id }))}
            columns={[{ key: 'algorithm_id', label: 'Implementation', fixed: true }, { key: 'custom_rank', label: 'Rank', numeric: true },
              { key: 'average_rank', label: 'Average rank', numeric: true }, { key: 'n_cases', label: 'Function blocks', numeric: true }]}
            configuration={context} fileName={release.entry.release_id + '-average-ranks'} />
          <section className="panel">
            <div className="section-heading"><div><h2>Friedman and Iman–Davenport</h2><p className="hint">Omnibus tests on matched function blocks.</p></div>
              <Badge tone={inference ? 'good' : 'warn'}>{inference ? 'Inference enabled' : 'Descriptive only'}</Badge>
            </div>
            <p><strong>Null hypothesis.</strong> The selected implementations have the same performance distribution across independent function blocks.</p>
            <p className="hint">Approximate p-values require at least 11 complete function blocks and 7 algorithms, with distinct functions and a defensible independent-block design. Fixed CEC functions may share structure. Use descriptive results when independence is uncertain.</p>
            <label className="check"><input type="checkbox" checked={independent} disabled={!enough}
              onChange={event => setIndependent(event.target.checked)} /> I can justify independence of the selected function blocks.</label>
            <p className="hint">Kendall’s W measures rank concordance from 0 to 1. It describes agreement across blocks and is unavailable for all-tied or insufficient data. This view reports no pairwise significance or multiple-testing correction.</p>
            <ResearchTable label="Omnibus statistics" rows={[
              { test: 'Friedman', statistic: effect?.statistic, df: effect?.df, p: inference?.friedmanP, effect: effect?.kendallW },
              { test: 'Iman–Davenport', statistic: inference && Number.isFinite(inference.f) ? inference.f : inference ? '∞' : null,
                df: inference ? effect!.df + ', ' + inference.df2 : null, p: inference?.imanDavenportP, effect: null },
            ]} columns={[{ key: 'test', label: 'Test', fixed: true }, { key: 'statistic', label: 'Statistic', numeric: true },
              { key: 'df', label: 'Degrees of freedom' }, { key: 'p', label: 'p-value', numeric: true },
              { key: 'effect', label: 'Kendall’s W', numeric: true }]}
              configuration={{ ...context, 'Independent blocks affirmed': independent ? 'Yes' : 'No' }} fileName={release.entry.release_id + '-omnibus'} />
            {inference && <p className="hint">Friedman {inference.friedmanP < alpha ? 'rejects' : 'does not reject'} the null at α = {alpha}. Iman–Davenport {inference.imanDavenportP < alpha ? 'rejects' : 'does not reject'} the null at the same level.</p>}
          </section>
          {ranking.used.length > 0 && <section className="panel">
            <h2>Wins, ties, and losses</h2><p className="hint">Counts are relative to the reference implementation. Net win rate is (wins − losses) divided by included blocks.</p>
            <div className="filters chart-filters"><Select label="Reference algorithm" value={baseline} onChange={setReference}
              options={ids.map(value => ({ value, label: algorithmName(value) }))} /></div>
            <ResearchTable label="Descriptive pairwise comparisons" rows={pairs}
              columns={[{ key: 'first', label: 'Reference', fixed: true }, { key: 'second', label: 'Comparator' },
                { key: 'wins', label: 'Wins', numeric: true }, { key: 'ties', label: 'Ties', numeric: true },
                { key: 'losses', label: 'Losses', numeric: true }, { key: 'net_win_rate', label: 'Net win rate', numeric: true }]}
              configuration={context} fileName={release.entry.release_id + '-wins-ties-losses'} />
          </section>}
        </>;
      }}</Resource>}
  </>;
}
export default function Statistics() {
  const session = useReleaseSession();
  return <ViewBoundary><Resource load={session.catalog}>{catalog => session.current ? <>
    <div className="panel filters release-selector"><ReleasePicker catalog={catalog} current={session.current.release_id} change={session.change} /></div>
    <Resource load={session.release}>{({ release, manifest }) => <Analysis key={release.entry.release_id} release={release}
      manifest={manifest!} query={session.query} change={session.change} />}</Resource>
  </> : <Notice title="No releases have been published" />}</Resource></ViewBoundary>;
}
