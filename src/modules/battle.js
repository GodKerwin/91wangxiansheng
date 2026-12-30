// v268 P2 split: pure battle simulation (no SQL / no broadcast).
// Protocol unchanged: returns {a, b, events, winner} as before.
// rand is injectable for deterministic unit tests; default Math.random.
export function simulateBattle(a, b, rand = Math.random) {
  const TEMPLATES = [
    [["重拳连打","hit",10,16,1],["破甲一击","hit",13,19,2],["残血收割","exec",12,18,2],["崩山绝技","ult",24,32,0]],
    [["疾风三连","hit",10,15,1],["回春掌","drain",11,16,2],["铁壁架势","guard",0,0,3],["天崩地裂","ult",23,31,0]],
    [["试探直拳","hit",10,14,1],["蓄力重炮","hit",15,20,3],["饮血刃","drain",12,17,2],["绝命一击","ult",25,33,0]],
    [["扫堂腿","hit",10,15,1],["金钟罩","guard",0,0,3],["断筋手","exec",11,17,2],["雷霆万钧","ult",23,30,0]],
    [["连环掌","hit",11,16,1],["穿心指","hit",13,18,2],["嗜血狂攻","drain",10,15,1],["万剑归宗","ult",24,33,0]],
    [["崩拳","hit",12,17,2],["回旋踢","hit",10,15,1],["绝杀令","exec",13,19,3],["开天辟地","ult",26,33,0]],
    [["绵掌","hit",10,14,1],["护体罡气","guard",0,0,2],["吸星大法","drain",11,16,2],["降龙十八掌","ult",24,32,0]],
    [["虎爪","hit",11,16,1],["夺命剪","exec",12,18,2],["蓄势待发","hit",14,20,3],["虎啸山林","ult",23,31,0]],
  ];
  const i1 = Math.floor(rand() * TEMPLATES.length);
  let i2 = Math.floor(rand() * TEMPLATES.length);
  if (i2 === i1) i2 = (i2 + 1) % TEMPLATES.length;
  const mk = (name, tpl) => ({ name, hp: 100, en: 20, shield: false, rage: false,
    skills: tpl.map(([n,t,lo,hi,cd]) => ({ n, t, lo, hi, cd, left: 0 })) });
  const A = mk(a, TEMPLATES[i1]), B = mk(b, TEMPLATES[i2]);
  const events = [];
  let turn = rand() < 0.5 ? 0 : 1;
  const fighters = [A, B];
  events.push({ kind: "intro", a: snap(A), b: snap(B), text: a + " VS " + b + "，" + fighters[turn].name + " 先手！" });
  for (let round = 1; round <= 60; round++) {
    const atk = fighters[turn], def = fighters[1 - turn];
    if (atk.hp <= 30 && !atk.rage) { atk.rage = true; events.push({ kind: "status", a: snap(A), b: snap(B), text: atk.name + " 血量告急，进入狂怒！" }); }
    let skill;
    const ult = atk.skills.find((x) => x.t === "ult");
    if (atk.en >= 100) skill = ult;
    else {
      let pool = atk.skills.filter((x) => x.t !== "ult" && x.left <= 0 && !(x.t === "guard" && atk.shield));
      pool = pool.filter((x) => !(x.t === "exec" && def.hp > 30 && rand() < 0.65));
      pool = pool.filter((x) => !(x.t === "drain" && atk.hp > 55 && rand() < 0.6));
      skill = pool.length && rand() < 0.82
        ? pool[Math.floor(rand() * pool.length)]
        : { n: "重拳", t: "hit", lo: 7, hi: 11, cd: 0, left: 0 };
    }
    if (skill.t === "guard") {
      atk.shield = true; atk.en = Math.min(100, atk.en + 14);
      events.push({ kind: "guard", atk: atk.name, skill: skill.n, a: snap(A), b: snap(B),
        text: atk.name + " 使出「" + skill.n + "」，架起护盾" });
    } else {
      let dmg = Math.round(skill.lo + rand() * (skill.hi - skill.lo));
      dmg = Math.round(dmg * (0.88 + rand() * 0.24));
      const crit = rand() < 0.12;
      if (crit) dmg = Math.round(dmg * 1.8);
      if (skill.t === "exec" && def.hp <= 30) dmg = Math.round(dmg * 1.4);
      if (atk.rage) dmg = Math.round(dmg * 1.15);
      let blocked = false;
      if (def.shield) { dmg = Math.max(1, Math.round(dmg * 0.45)); def.shield = false; blocked = true; }
      def.hp = Math.max(0, def.hp - dmg);
      let heal = 0;
      if (skill.t === "drain" && atk.hp <= 55 && def.hp > 0) {
        heal = Math.min(100 - atk.hp, Math.round(dmg * 0.45)); atk.hp += heal;
      }
      if (skill.t === "ult") atk.en = 0;
      else { atk.en = Math.min(100, atk.en + 16 + Math.floor(rand() * 9)); def.en = Math.min(100, def.en + 10); }
      events.push({ kind: "hit", atk: atk.name, skill: skill.n, dmg, crit, ult: skill.t === "ult",
        blocked, heal, a: snap(A), b: snap(B),
        text: atk.name + "「" + skill.n + "」" + (crit ? "暴击！" : "") + "打掉 " + def.name + " " + dmg + " 血" +
          (blocked ? "（护盾减伤）" : "") + (heal ? "，吸回 " + heal + " 血" : "") });
    }
    if (skill.cd) skill.left = skill.cd + 1;
    for (const f of fighters) for (const x of f.skills) if (x.left > 0) x.left -= 1;
    if (def.hp <= 0) {
      events.push({ kind: "ko", winner: atk.name, a: snap(A), b: snap(B),
        text: def.name + " 倒下了！" + atk.name + " 获胜（剩余 " + atk.hp + " 血）" });
      return { a: pub(A), b: pub(B), events, winner: atk.name };
    }
    turn = 1 - turn;
  }
  const winner = A.hp === B.hp ? (rand() < 0.5 ? A : B) : (A.hp > B.hp ? A : B);
  events.push({ kind: "ko", winner: winner.name, a: snap(A), b: snap(B),
    text: "60 回合打满，" + winner.name + " 凭血量优势获胜！" });
  function snap(f) { return { hp: f.hp, en: f.en, shield: f.shield, rage: f.rage }; }
  function pub(f) { return { name: f.name, skills: f.skills.map((x) => x.n) }; }
  return { a: pub(A), b: pub(B), events, winner: winner.name };
}
