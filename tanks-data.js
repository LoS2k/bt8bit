// Танки гри. Числа взято з самої гри (tree.txt і характеристики префабів). Міняєш баланс у грі - онови й тут.
// v: міцність, броня (мм), урон, пробиття (мм), перезарядка (с), швидкість (м/с)
window.TB_TANKS = [
  { id: 'HT_KV2', name: 'KV-2', nation: 'east', tier: 1, cal: 152, rack: 36, v: [1450, 105, 540, 120, 14, 7.5] },
  { id: 'MT_T34_85', name: 'Т-34-85', nation: 'east', tier: 2, cal: 85, rack: 55, v: [1100, 90, 220, 145, 5.5, 12] },
  { id: 'TD_M18_Hellcat', name: 'M18 Hellcat', nation: 'west', tier: 1, cal: 76, rack: 45, v: [780, 32, 230, 165, 5.8, 17] },
  { id: 'SPG_M7_Priest', name: 'M7 Priest', nation: 'west', tier: 1, cal: 105, rack: 60, v: [600, 30, 450, 70, 16, 10] },
  { id: 'LT_M24_Chaffee', name: 'M24 Chaffee', nation: 'west', tier: 2, cal: 75, rack: 48, v: [750, 45, 130, 110, 3.5, 15] },
  { id: 'TD_FV4005', name: 'FV4005', nation: 'west', tier: 5, cal: 183, rack: 20, v: [1850, 60, 1100, 265, 22, 9.5] },
  { id: 'HT_Tiger_I', name: 'Tiger I', nation: 'north', tier: 1, cal: 88, rack: 60, v: [1600, 130, 300, 165, 8, 9] },
  { id: 'TD_Jagdpanther', name: 'Jagdpanther', nation: 'north', tier: 2, cal: 88, rack: 57, v: [1200, 115, 380, 220, 9, 10] },
  { id: 'TD_Sturmtiger', name: 'Sturmtiger', nation: 'north', tier: 5, cal: 380, rack: 14, v: [2300, 165, 1050, 150, 24, 8.5] },
  { id: 'MT_Leopard_2', name: 'Leopard 2', nation: 'north', tier: 8, cal: 120, rack: 42, v: [3200, 255, 540, 410, 6.2, 16] },
  { id: 'LT_AMX_ELC', name: 'AMX ELC', nation: 'euro', tier: 1, cal: 90, rack: 36, v: [640, 28, 240, 150, 6.5, 17] },
  { id: 'TD_AMX_10_RC', name: 'AMX 10 RC', nation: 'euro', tier: 5, cal: 105, rack: 38, v: [1650, 48, 420, 280, 7.5, 20] },
  { id: 'HT_Oplot', name: 'БМ Оплот', en: 'BM Oplot', nation: 'euro', tier: 8, cal: 125, rack: 43, v: [3450, 285, 560, 395, 7, 15] },
  { id: 'HT_Type_99', name: 'Type 99', nation: 'asia', tier: 8, cal: 125, rack: 41, v: [3400, 280, 555, 400, 6.8, 15] },
  { id: 'MT_Merkava_4', name: 'Merkava Mk 4', nation: 'premium', tier: 8, cal: 120, rack: 48, v: [3550, 265, 535, 395, 6.9, 14], gold: 5000 }
];
window.TB_CLASS = { HT: ['Штурм', 'Assault'], TD: ['Підтримка', 'Support'], LT: ['Розвідка', 'Recon'], SPG: ['Арта', 'Artillery'], MT: ['Універсал', 'Medium'] };
window.TB_NATION = { east: ['East Coalition', 'East Coalition'], west: ['West Alliance', 'West Alliance'], north: ['Northern Front', 'Northern Front'], euro: ['Euro Union', 'Euro Union'], asia: ['Asian Pact', 'Asian Pact'], premium: ['Преміум', 'Premium'] };
window.tbClass = t => t.id.split('_')[0];
