// Display groups only. Eligibility and stock movements belong to the kitchen RPC.
// Use material IDs for mixed categories (e.g. chicken stock, sauce cups, potatoes).
const IssueGroups = (() => {
  const groups = [
    ["الدجاج", "PROT-chicken_breast PROT-chicken_whole"],
    ["اللحوم", "PROT-beef_brisket PROT-beef_fillet PROT-beef_forequarter PROT-beef_liver PROT-beef_mince PROT-beef_striploin EX-PR01 RAW-063 RAW-127"],
    ["البحريات", "PROT-fish_fillet PROT-salmon PROT-shrimp RAW-131"],
    ["الكربوهيدرات", "VEG-001 VEG-037 RAW-002 RAW-003 RAW-006 RAW-007 RAW-008 RAW-009 RAW-010 RAW-012 RAW-039 RAW-040 RAW-041 RAW-055 RAW-057 RAW-058 RAW-078 RAW-113"],
    ["الصوصات", "RAW-016 RAW-017 RAW-018 RAW-019 RAW-020 RAW-021 RAW-022 RAW-023 RAW-025 RAW-029 RAW-031 RAW-046 RAW-053 RAW-088"],
    ["البهارات", "EX-SP01 EX-SP02 EX-SP04 RAW-015 RAW-024 RAW-043 RAW-044 RAW-045 RAW-047 RAW-050 RAW-052 RAW-054 RAW-080 RAW-083 RAW-084 RAW-085 RAW-086 RAW-090 RAW-091 RAW-099 RAW-100 RAW-103 RAW-104 RAW-111 RAW-112 RAW-132"],
    ["الزيوت والدهون", "RAW-001 RAW-033 RAW-059"],
    ["الخضار والفواكه", "EX-DA10 EX-DA12 RAW-030 RAW-034 RAW-056 RAW-070 RAW-092 RAW-096 RAW-117"],
    ["الألبان والبيض", "PROT-eggs EX-DA02 EX-DA07 COF-010 COF-015 RAW-026 RAW-027 RAW-028 RAW-032 RAW-060 RAW-062 RAW-064 RAW-065 RAW-066 RAW-067 RAW-120"],
    ["المخبوزات", "EX-DA04 RAW-069"],
    ["مستلزمات الحلويات", "EX-SW01 COF-019 COF-020 RAW-004 RAW-013 RAW-036 RAW-037 RAW-042 RAW-074 RAW-075 RAW-076 RAW-077 RAW-093 RAW-097 RAW-098 RAW-109 RAW-116 RAW-122 RAW-123 RAW-124 RAW-125"],
    ["التغليف والبلاستيك", "EX-PAPER-TRAY COF-021 COF-022 COF-023 COF-024 COF-025 COF-026 COF-027 COF-028"],
    ["النظافة", "COF-031 PAC-006 PAC-008 PAC-009 PAC-020 PAC-021 PAC-022 PAC-023 PAC-024 PAC-025 PAC-042 PAC-043 PAC-048 PAC-055 PAC-056 PAC-057 PAC-058 PAC-059 PAC-060 PAC-061 PAC-064"],
    ["القهوة والمشروبات", ""],
    ["أصناف أخرى", ""]
  ];
  const labels = Object.freeze(groups.map(([label]) => label));
  const byId = new Map();
  for (const [label, ids] of groups) {
    if (ids) for (const id of ids.split(" ")) byId.set(id, label);
  }

  // New stock items remain searchable even before a specific grouping is added.
  function group({id = "", name = ""}) {
    if (byId.has(id)) return byId.get(id);
    const n = name.trim().replace(/[أإآ]/g, "ا");
    if (/^(غسيل |كلور |مطهر |صابون |منظف |سائل تنظيف |قفازات |اكياس بلدية|مناديل |كمامات)/.test(n)) return "النظافة";
    if (id.startsWith("PAC-") || /^(كوب |اكواب |غطاء |علبة |علب |اكياس |حاوية |ورق )/.test(n)) return "التغليف والبلاستيك";
    if (/^(بهار|مرق|ملح|سماق|كمون|بابريكا|كركم|فلفل اسود|ثوم بودر|بصل بودر)/.test(n)) return "البهارات";
    if (/^(صوص|صلصة|مايونيز|كاتشب|كتشب|شطة|خردل|خل |معجون فلفل|دبس )/.test(n)) return "الصوصات";
    if (/^(بطاط|ارز|رز |مكرون|معكرون|كينوا|شوفان|برغل)/.test(n)) return "الكربوهيدرات";
    if (id.startsWith("VEG-")) return "الخضار والفواكه";
    if (id.startsWith("PROT-chicken") || /^(دجاج|صدور دجاج|صدر دجاج|افخاذ دجاج|اجنحة دجاج)/.test(n)) return "الدجاج";
    if (id.startsWith("PROT-beef") || /^(لحم|كبدة|فيليه بقر|ستيك|مرتديلا|بيبروني|تيركي)/.test(n)) return "اللحوم";
    if (/^(سمك|فيليه سمك|سالمون|سلمون|جمبري|روبيان|تونة)/.test(n)) return "البحريات";
    if (/^(زيت |زبدة|سمن)/.test(n)) return "الزيوت والدهون";
    if (/^(بيض|حليب|جبن|زبادي|لبن|قشطة|كريمة طبخ)/.test(n)) return "الألبان والبيض";
    if (/^(خبز|توست|تورتيلا)/.test(n)) return "المخبوزات";
    if (/^(سكر|دقيق|شوكولا|كاكاو|بسكويت|فانيليا|عسل)/.test(n)) return "مستلزمات الحلويات";
    if (/^(COF-|DR-)/.test(id) || /^(قهوة|بن |شاي|عصير |مياه|مشروب)/.test(n)) return "القهوة والمشروبات";
    return "أصناف أخرى";
  }
  return Object.freeze({labels, group});
})();
