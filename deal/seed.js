/* TWH demo seed: the companies and products every demo starts with. Made up data;
   BIN and IBAN only have the right format. Loaded by the deal room in the browser
   (window.TWH_SEED) and by the Vercel functions in api/ (require). */
(function () {
const SEED = { companies: [
  { role:'supplier', name:'ТОО «Кондитерский дом Алатау»', country:'Казахстан', reg:'041240004821', email:'sales@alatau-demo.kz', city:'Алматы',
    rep:'Ахметов А.К., директор', lawyer:'Нурланова Д.С.', address:'г. Алматы, ул. Розыбакиева 247', bank:'АО «Alatau City Bank»', iban:'KZ123456789012345678', swift:'TSESKZKA',
    certs:['eaeu_decl','quality_cert','gost'], export_to:['UZ','KG','TJ'], lead_time_days:12,
    products:[
      { name:'Вафли сахарные «Алтын»', description:'Вафли с жировой начинкой, короб 5 кг', hs:'1905.32', unit:'кг', price:2.35, moq:2000, packaging:'Гофротара (картон), 5 кг', shelf_life_months:9, standard:'СТ РК 1183-2003', pack:{ per_box:5, net_box:5, gross_box:5.45, m3_box:0.021 } },
      { name:'Печенье сахарное «Медеу»', description:'Сахарное печенье, короб 4 кг', hs:'1905.31', unit:'кг', price:1.90, moq:1000, packaging:'Гофротара (картон), 4 кг', shelf_life_months:6, standard:'ГОСТ 24901-2014', pack:{ per_box:4, net_box:4, gross_box:4.4, m3_box:0.018 } },
      { name:'Пряники «Жетысу» с начинкой', description:'Печатные пряники с повидлом, короб 3 кг', hs:'1905.90.20', unit:'кг', price:2.10, moq:1000, packaging:'Гофротара (картон), 3 кг', shelf_life_months:4, standard:'ГОСТ 15810-2014', pack:{ per_box:3, net_box:3, gross_box:3.35, m3_box:0.016 } } ] },
  { role:'supplier', name:'ТОО «Тараз Тәтті»', country:'Казахстан', reg:'150540011223', email:'export@taraz-demo.kz', city:'Тараз',
    rep:'Сейткали Н.Б., директор', address:'г. Тараз, пр. Жамбыла 12', bank:'АО «Bank RBK»', iban:'KZ556010002000654321', swift:'KINCKZKA',
    certs:['eaeu_decl','quality_cert','halal'], export_to:['UZ','TJ'], lead_time_days:20,
    products:[
      { name:'Вафли «Тараз» шоколадные (60 г / 40 шт)', description:'Вафли в пачке 60 г, 40 пачек в коробе', hs:'1905329900', unit:'шт', price:0.19, moq:9000, packaging:'Гофротара (картон), 40 шт', shelf_life_months:8, standard:'СТ РК 1183-2003', pack:{ per_box:40, net_box:2.4, gross_box:2.62, m3_box:0.0106 } },
      { name:'Вафли «Тараз» шоколадные (270 г / 18 шт)', description:'Вафли в пачке 270 г, 18 пачек в коробе', hs:'1905329900', unit:'шт', price:0.59, moq:4500, packaging:'Гофротара (картон), 18 шт', shelf_life_months:8, standard:'СТ РК 1183-2003', pack:{ per_box:18, net_box:4.86, gross_box:5.13, m3_box:0.0189 } },
      { name:'Вафли глазированные «Жайлау» (3,7 кг / короб)', description:'Весовые глазированные вафли, короб 3,7 кг', hs:'1905329900', unit:'кг', price:2.00, moq:555, packaging:'Гофротара (картон), 3,7 кг', shelf_life_months:6, standard:'СТ РК 1183-2003', pack:{ per_box:3.7, net_box:3.7, gross_box:4.23, m3_box:0.0201 } },
      { name:'Печенье овсяное', description:'Овсяное печенье, короб 3 кг', hs:'1905319900', unit:'кг', price:1.80, moq:3000, packaging:'Гофротара (картон), 3 кг', shelf_life_months:5, standard:'ГОСТ 24901-2014', pack:{ per_box:3, net_box:3, gross_box:3.3, m3_box:0.015 } } ] },
  { role:'supplier', name:'ТОО «Шымкент Кондитер»', country:'Казахстан', reg:'090340012345', email:'info@shymkent-demo.kz', city:'Шымкент',
    rep:'Абенов Е.С., директор', address:'г. Шымкент, ул. Байтурсынова 5', bank:'АО «ForteBank»', iban:'KZ986010002000123456', swift:'IRTYKZKA',
    certs:['eaeu_decl','halal','iso22000'], export_to:[], lead_time_days:45,
    products:[
      { name:'Вафельные трубочки со сгущёнкой', description:'Трубочки в индивидуальной упаковке, короб 2,5 кг', hs:'1905.32', unit:'кг', price:3.40, moq:500, packaging:'Гофротара (картон), 2,5 кг', shelf_life_months:6, standard:'СТ РК 1183-2003', pack:{ per_box:2.5, net_box:2.5, gross_box:2.8, m3_box:0.014 } } ] },
  { role:'buyer', name:'ООО «Торговый дом Самарканд»', country:'Узбекистан', reg:'ИНН 302456789', email:'buy@samarkand-demo.uz',
    rep:'Каримов Ш.Р., генеральный директор', address:'г. Ташкент, ул. Амира Темура 15', bank:'АКБ «Ипотека-банк»', iban:'UZ987654321098765432', swift:'IPTBUZ22' }
] };
if (typeof module !== 'undefined' && module.exports) module.exports = SEED;
if (typeof window !== 'undefined') window.TWH_SEED = SEED;
})();
