export const base = (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');
export const route = (path = '') => base + '/' + path.replace(/^\/+/, '');
export const project = (path = '') => route('metabench/' + path);
export const repository = import.meta.env.PUBLIC_REPOSITORY_URL || 'https://github.com/OpenOptHub/MetaBench';
export const mealpy = 'https://github.com/thieu1995/mealpy';
export const opfunu = 'https://github.com/thieu1995/opfunu';
export const mealpyDocs = 'https://mealpy.readthedocs.io/en/latest/';
export const catalog = import.meta.env.PUBLIC_CATALOG_URL || route('data/releases.json');

export const mainNav = [
  { title: 'Projects', href: route('projects/') },
  { title: 'About', href: route('about/') },
  { title: 'Contribute', href: route('contribute/') },
];
export const projectNav = [
  { title: 'Overview', href: project(), icon: 'grid' },
  { title: 'Leaderboard', href: project('leaderboard/'), icon: 'trophy' },
  { title: 'Compare', href: project('compare/'), icon: 'chart' },
  { title: 'Algorithms', href: project('algorithms/'), icon: 'network' },
  { title: 'Benchmarks', href: project('benchmarks/'), icon: 'target' },
  { title: 'Statistics', href: project('statistics/'), icon: 'statistics' },
  { title: 'Datasets', href: project('datasets/'), icon: 'database' },
  { title: 'Methodology', href: project('methodology/'), icon: 'flask' },
  { title: 'Docs', href: project('documentation/'), icon: 'book' },
] as const;
