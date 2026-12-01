export const GRADE_NAMES = [
  '一年级',
  '二年级',
  '三年级',
  '四年级',
  '五年级',
  '六年级'
];

// Four grade has seven classes; every other grade has six.
export const CLASS_COUNTS = { 1: 6, 2: 6, 3: 6, 4: 7, 5: 6, 6: 6 };

export const PROJECTS = {
  run: {
    name: '中长跑',
    venue: '逸盛田径场',
    grades: [1, 2, 3, 4, 5, 6],
    genderRequired: true,
    team: false,
    quota: { male: 2, female: 2 },
    distance: (grade) => grade <= 2 ? '300米' : (grade <= 4 ? '600米' : '900米'),
    rules: [
      '竞赛地点：逸盛田径场；参赛单位：一至六年级各班。',
      '项目：一、二年级男、女子300米；三、四年级男、女子600米；五、六年级男、女子900米。',
      '参赛办法：各班限报2男2女。',
      '竞赛办法：采用国家体育总局审定的最新田径竞赛规则；站立式起跑，进入第一个弯道方可抢道；单项录取前六名。'
    ]
  },
  single: {
    name: '1分钟单摇跳绳',
    venue: '逸盛篮球场',
    grades: [1, 2, 3, 4, 5, 6],
    genderRequired: true,
    team: false,
    quota: { male: 5, female: 5 },
    rules: [
      '竞赛地点：逸盛篮球场；参赛单位：一至六年级各班。',
      '项目：1分钟单摇跳绳；各年级自备跳绳，跳绳不限。',
      '参赛办法：各班限报5男5女。'
    ]
  },
  long: {
    name: '2分钟长绳绕“8”字',
    venue: '逸盛篮球场',
    grades: [3, 4, 5, 6],
    genderRequired: false,
    team: true,
    quota: { total: 12 },
    roles: ['摇绳', '跳绳'],
    rolesets: { '摇绳': 2, '跳绳': 10 },
    rules: [
      '竞赛地点：逸盛篮球场；参赛单位：三至六年级各班。',
      '项目：2分钟长绳绕“8”字；比赛用绳大会提供（太仓绳/麻纱绳），摇绳学生之间间距4米。',
      '参赛办法：各班限报12人（男女不限，2人摇绳，10人跳）。'
    ]
  },
  double: {
    name: '1分钟双人合作跳绳',
    venue: '逸盛篮球场',
    grades: [1, 2],
    genderRequired: false,
    team: true,
    quota: { total: 10 },
    pairs: 5,
    pairSize: 2,
    rules: [
      '竞赛地点：逸盛篮球场；参赛单位：一、二年级各班。',
      '项目：1分钟双人合作跳绳；比赛用绳自备，左右两人各手持绳的一端，两人一左一右站位。',
      '参赛办法：各班限报10人（五组，每组2人），男女不限。'
    ]
  }
};

export const PROJECT_ORDER = ['run', 'single', 'long', 'double'];

export function getPublicCatalog() {
  return {
    gradeNames: GRADE_NAMES,
    classCounts: CLASS_COUNTS,
    projects: PROJECT_ORDER.map((key) => {
      const project = PROJECTS[key];
      return {
        key,
        name: project.name,
        venue: project.venue,
        grades: project.grades,
        genderRequired: project.genderRequired,
        team: project.team,
        quota: project.quota,
        roles: project.roles || null,
        pairs: project.pairs || null,
        pairSize: project.pairSize || null,
        rules: project.rules
      };
    })
  };
}

export function distanceFor(projectKey, grade) {
  return PROJECTS[projectKey]?.distance?.(grade) || '';
}

export function classLabel(entry) {
  return `${GRADE_NAMES[entry.grade - 1]}${entry.classNo}班`;
}
