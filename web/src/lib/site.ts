export const base = (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');
export const route = (path = '') => base + '/' + path.replace(/^\/+/, '');
export const project = route;
export const repository = import.meta.env.PUBLIC_REPOSITORY_URL || 'https://github.com/OpenOptHub/MetaBench';
export const organization = 'https://openopthub.github.io/';
export const mealpy = 'https://github.com/thieu1995/mealpy';
export const opfunu = 'https://github.com/thieu1995/opfunu';
export const mealpyDocs = 'https://mealpy.readthedocs.io/en/latest/';
export const catalog = import.meta.env.PUBLIC_CATALOG_URL || route('data/releases.json');

export const projectNav = [
  { title: 'Overview', path: '', icon: 'grid' },
  { title: 'Leaderboard', path: 'leaderboard/', icon: 'trophy' },
  { title: 'Compare', path: 'compare/', icon: 'chart' },
  { title: 'Algorithms', path: 'algorithms/', icon: 'network' },
  { title: 'Benchmarks', path: 'benchmarks/', icon: 'target' },
  { title: 'Statistics', path: 'statistics/', icon: 'statistics' },
  { title: 'Datasets', path: 'datasets/', icon: 'database' },
  { title: 'Methodology', path: 'methodology/', icon: 'flask' },
  { title: 'Docs', path: 'documentation/', icon: 'book' },
] as const;
