// Words a gift may not contain. Matched after dropping spaces, punctuation and case,
// so "赌 博" and "赌-博" are caught too. Add words to the list and redeploy to take effect.
// Keep entries at least two characters long, and avoid words that sit inside ordinary wishes
// ("大麻" is in "大麻烦", "贷款" in "早日还清贷款").

const WORDS = [
  // 色情
  '色情', '裸聊', '约炮', '一夜情', '援交', '黄片', '成人视频', '做爱', '性交易', '卖淫', '嫖娼', '包夜', '上门服务',
  // 赌博、诈骗、引流
  '赌博', '赌场', '博彩', '六合彩', '时时彩', '百家乐', '网赌', '赌球', '刷单', '兼职日结', '代孕', '套现', '洗钱',
  '网贷', '征信修复', '加微信', '加我微信', '加vx', '加qq', '扫码领取', '免费领取', '高额返利',
  // 违禁品
  '毒品', '冰毒', '海洛因', '摇头丸', 'k粉', '枪支', '仿真枪', '迷药', '迷幻药', '假证', '办证', '发票代开',
  // 暴力、仇恨
  '杀了你', '去死', '炸弹', '恐怖袭击', '自杀', '砍死',
  // 政治敏感（常见词，按需要补充）
  '法轮', '六四', '天安门事件', '台独', '藏独', '疆独', '港独', '翻墙', '共匪',
  // 辱骂
  '傻逼', '煞笔', '草泥马', '操你', '你妈死', '贱人', '婊子', '狗日', '尼玛死',
];

const NORMALIZE = /[\s\p{P}\p{S}_]/gu;
const LIST = WORDS.map((w) => w.toLowerCase().replace(NORMALIZE, '')).filter((w) => w.length >= 2);

/** The first banned word found in the text, or null. */
export function findBanned(text) {
  const flat = String(text).toLowerCase().replace(NORMALIZE, '');
  for (const word of LIST) if (flat.includes(word)) return word;
  return null;
}
