const marketProducts = new Map([
  ["laptop-1", { name: "Dell Latitude 5430", listedPriceMwk: 1650000 }],
  ["laptop-2", { name: "Lenovo X1 Yoga G3", listedPriceMwk: 1220000 }],
  ["laptop-3", { name: "Dell Latitude 7390", listedPriceMwk: 780000 }],
  ["laptop-4", { name: "HP 840 G7", listedPriceMwk: 1340000 }],
  ["laptop-5", { name: "Dell Latitude 5420", listedPriceMwk: 1230000 }],
  ["laptop-6", { name: "HP EliteBook 1040 G8", listedPriceMwk: 2070000 }],
  ["laptop-7", { name: "Dell Latitude 7290", listedPriceMwk: 780000 }],
  ["laptop-8", { name: "Apple MacBook Air M1 (2020)", listedPriceMwk: 2070000 }],
  ["laptop-9", { name: "HP ProBook x360 11 EE G7", listedPriceMwk: 530000 }],
  ["laptop-10", { name: "HP 450 G6", listedPriceMwk: 1080000 }],
  ["laptop-11", { name: "HP EliteBook 850 G6", listedPriceMwk: 1260000 }],
  ["laptop-12", { name: "Dell Latitude 3120", listedPriceMwk: 600000 }],
  ["laptop-13", { name: "Dell Latitude 7490", listedPriceMwk: 780000 }],
  ["laptop-14", { name: "Dell Latitude 7420", listedPriceMwk: 1620000 }],
  ["laptop-15", { name: "Microsoft Surface Laptop Go 2", listedPriceMwk: 1020000 }],
  ["server-r720xd", { name: "Dell PowerEdge R720xd", listedPriceMwk: 4999999 }],
  ["server-cabinet", { name: "Server Rack Cabinet", listedPriceMwk: 7499999 }],
]);

function getMarketProduct(productId) {
  return typeof productId === "string" ? marketProducts.get(productId) || null : null;
}

module.exports = { getMarketProduct };
