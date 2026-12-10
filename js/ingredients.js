// 具材の種類（「種類ごとに指名」設定で使う）
export const CATEGORIES = [
  { id: 'yasai', label: '野菜・きのこ', short: '野菜' },
  { id: 'niku', label: '肉・魚介', short: '肉魚' },
  { id: 'sonota', label: '豆腐・練り物・ほか', short: 'ほか' },
];
// プリセット具材
export const PRESETS = [
  { name: '白菜', emoji: '🥬', cat: 'yasai' }, { name: '長ねぎ', emoji: '🧅', cat: 'yasai' }, { name: '春菊', emoji: '🌿', cat: 'yasai' },
  { name: 'しいたけ', emoji: '🍄', cat: 'yasai' }, { name: 'えのき', emoji: '🍄', cat: 'yasai' }, { name: 'しめじ', emoji: '🍄', cat: 'yasai' },
  { name: 'まいたけ', emoji: '🍄', cat: 'yasai' }, { name: 'にんじん', emoji: '🥕', cat: 'yasai' }, { name: '大根', emoji: '🥢', cat: 'yasai' },
  { name: '水菜', emoji: '🥗', cat: 'yasai' }, { name: 'もやし', emoji: '🌱', cat: 'yasai' }, { name: 'ニラ', emoji: '🌱', cat: 'yasai' },
  { name: 'キャベツ', emoji: '🥬', cat: 'yasai' }, { name: 'じゃがいも', emoji: '🥔', cat: 'yasai' }, { name: 'かぼちゃ', emoji: '🎃', cat: 'yasai' },
  { name: 'トマト', emoji: '🍅', cat: 'yasai' }, { name: 'ごぼう', emoji: '🥢', cat: 'yasai' }, { name: '豆腐', emoji: '⬜', cat: 'sonota' },
  { name: '厚揚げ', emoji: '🟫', cat: 'sonota' }, { name: '油揚げ', emoji: '🟨', cat: 'sonota' }, { name: 'こんにゃく', emoji: '🔷', cat: 'sonota' },
  { name: '糸こんにゃく', emoji: '🍜', cat: 'sonota' }, { name: '豚バラ', emoji: '🐖', cat: 'niku' }, { name: '牛肉', emoji: '🐄', cat: 'niku' },
  { name: '鶏もも', emoji: '🐔', cat: 'niku' }, { name: '鶏つくね', emoji: '🍡', cat: 'niku' }, { name: 'ラム肉', emoji: '🐑', cat: 'niku' },
  { name: 'ソーセージ', emoji: '🌭', cat: 'niku' }, { name: '餃子', emoji: '🥟', cat: 'sonota' }, { name: 'たら', emoji: '🐟', cat: 'niku' },
  { name: '鮭', emoji: '🍣', cat: 'niku' }, { name: 'ぶり', emoji: '🐟', cat: 'niku' }, { name: 'えび', emoji: '🦐', cat: 'niku' },
  { name: 'かに', emoji: '🦀', cat: 'niku' }, { name: 'ほたて', emoji: '🐚', cat: 'niku' }, { name: 'あさり', emoji: '🐚', cat: 'niku' },
  { name: '牡蠣', emoji: '🦪', cat: 'niku' }, { name: 'ちくわ', emoji: '🍢', cat: 'sonota' }, { name: 'はんぺん', emoji: '⬜', cat: 'sonota' },
  { name: 'つみれ', emoji: '🍡', cat: 'sonota' }, { name: '餅', emoji: '🍡', cat: 'sonota' }, { name: 'うどん', emoji: '🍜', cat: 'sonota' },
  { name: '春雨', emoji: '🍜', cat: 'sonota' }, { name: 'チーズ', emoji: '🧀', cat: 'sonota' }, { name: 'ゆで卵', emoji: '🥚', cat: 'sonota' },
];
