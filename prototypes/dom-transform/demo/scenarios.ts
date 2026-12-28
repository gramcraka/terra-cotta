/**
 * Pairs of views. `data-truth` says which elements a person would call the same thing.
 * The matcher never sees it; the demo and the tests use it to mark the result.
 */
export interface Scenario {
  id: string;
  name: string;
  note: string;
  from: () => string;
  to: () => string;
}

const pot = (body: string, colour: string, ground: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="${ground}"/><ellipse cx="100" cy="172" rx="58" ry="9" fill="#0002"/><path d="${body}" fill="${colour}"/><path d="${body}" fill="#fff3" transform="translate(66 0) scale(.34 1)"/></svg>`,
  )}`;

const VASE = "M82 30h36l-6 26c34 18 44 42 34 74-5 20-16 34-24 42H78c-8-8-19-22-24-42-10-32 0-56 34-74z";
const BOWL = "M34 88h132c0 44-24 74-46 84H80C58 162 34 132 34 88z";
const JUG = "M74 36h52l-4 30c22 22 30 78 12 106H66C48 144 56 88 78 66z";
const CUP = "M56 62h88l-8 104c-1 4-4 6-8 6H72c-4 0-7-2-8-6z";

const pots = [
  { id: "moon", name: "Moon vase", price: "$140", by: "Ines Ferrol", src: pot(VASE, "#e9e2d3", "#3c5a6b") },
  { id: "ember", name: "Ember bowl", price: "$64", by: "Tom Achebe", src: pot(BOWL, "#d9542b", "#f3d9c4") },
  { id: "reed", name: "Reed jug", price: "$88", by: "Ines Ferrol", src: pot(JUG, "#7d8f54", "#e8ead9") },
  { id: "tide", name: "Tide cup", price: "$32", by: "Mai Sorensen", src: pot(CUP, "#2f7f8c", "#cfe5e4") },
  { id: "soot", name: "Soot vase", price: "$120", by: "Tom Achebe", src: pot(VASE, "#2b2a2e", "#d8b9a6") },
  { id: "chalk", name: "Chalk bowl", price: "$58", by: "Mai Sorensen", src: pot(BOWL, "#f4f1ea", "#b8563a") },
];

const shopHeader = (sub: string) => `
  <header class="bar" data-truth="bar"><strong data-truth="brand">Kiln Street</strong><span data-truth="sub">${sub}</span>
  <button class="quiet" data-truth="basket">Basket (2)</button></header>`;

const gallery = () => `${shopHeader("Six new pieces")}
  <div class="grid" data-truth="pieces">${pots
    .map(
      (p) => `<article class="card" data-go data-truth="card-${p.id}"><img src="${p.src}" alt="${p.name}" data-truth="img-${p.id}">
      <h3 data-truth="name-${p.id}">${p.name}</h3><p data-truth="price-${p.id}">${p.price}</p></article>`,
    )
    .join("")}</div>`;

const detail = () => {
  const [, p] = pots;
  const others = pots.filter((o) => o !== p);
  return `${shopHeader("Back to all pieces")}
  <main class="detail" data-truth="pieces"><section class="hero" data-truth="card-${p.id}"><img src="${p.src}" alt="${p.name}" data-truth="img-${p.id}">
    <div><h1 data-truth="name-${p.id}">${p.name}</h1><p class="price" data-truth="price-${p.id}">${p.price}</p>
    <p>Thrown in one pull, then fired with ash so the rim breaks to orange. Holds about a litre.</p>
    <button class="main" data-go>Add to basket</button></div></section>
    <aside>${others
      .map((o) => `<a href="#${o.id}" class="mini" data-go data-truth="card-${o.id}"><img src="${o.src}" alt="${o.name}" data-truth="img-${o.id}"><span data-truth="name-${o.id}">${o.name}</span></a>`)
      .join("")}</aside></main>`;
};

const orders = [
  { no: "1048", who: "Priya Raman", what: "Ember bowl", state: "Packed" },
  { no: "1049", who: "Leo Brandt", what: "Tide cup", state: "Paid" },
  { no: "1050", who: "Asha Okoro", what: "Moon vase", state: "Paid" },
  { no: "1051", who: "Jun Tanaka", what: "Ember bowl", state: "Sent" },
];
const ordersHeader = `<header class="bar" data-truth="bar"><strong data-truth="brand">Orders</strong><button class="quiet" data-go data-truth="view">Change view</button></header>`;

const table = () => `${ordersHeader}<table><thead><tr><th>Order</th><th>Customer</th><th>Piece</th><th>Status</th><th></th></tr></thead><tbody data-truth="orders">${orders
  .map(
    (o) => `<tr data-truth="order-${o.no}"><td data-truth="no-${o.no}">${o.no}</td><td data-truth="who-${o.no}">${o.who}</td><td data-truth="what-${o.no}">${o.what}</td>
    <td><span class="chip ${o.state}" data-truth="state-${o.no}">${o.state}</span></td><td><button class="quiet" data-truth="edit-${o.no}">Edit</button></td></tr>`,
  )
  .join("")}</tbody></table>`;

const cards = () => `${ordersHeader}<ul class="grid two" data-truth="orders">${[2, 0, 3, 1]
  .map((i) => orders[i])
  .map(
    (o) => `<li class="card pad" data-truth="order-${o.no}"><div class="row"><h3 data-truth="who-${o.no}">${o.who}</h3><span class="chip ${o.state}" data-truth="state-${o.no}">${o.state}</span></div>
    <p data-truth="what-${o.no}">${o.what}</p><div class="row"><span class="dim" data-truth="no-${o.no}">${o.no}</span><button class="quiet" data-truth="edit-${o.no}">Edit</button></div></li>`,
  )
  .join("")}</ul>`;

const task = (id: string, text: string, who: string, done = false) =>
  `<li class="task ${done ? "done" : ""}" data-truth="task-${id}"><input type="checkbox" aria-label="Done" ${done ? "checked" : ""} data-truth="check-${id}"><span data-truth="text-${id}">${text}</span><em data-truth="by-${id}">${who}</em></li>`;
const tasksHeader = (n: number) => `<header class="bar" data-truth="bar"><strong data-truth="brand">Studio jobs</strong><span data-truth="count">${n} jobs open</span></header>`;

const tasks = () => `${tasksHeader(5)}<ul class="tasks" data-truth="tasks">${[
  task("wedge", "Wedge clay for Thursday's class", "Mai"),
  task("bisque", "Load the bisque kiln", "Tom"),
  task("order", "Order cobalt oxide", "Mai"),
  task("shelf", "Fix the drying shelf", "Ines"),
  task("photo", "Photograph the new vases", "Tom"),
].join("")}</ul>`;

const tasksLater = () => `${tasksHeader(4)}<ul class="tasks" data-truth="tasks">${[
  task("photo", "Photograph the new vases and bowls", "Tom"),
  task("wedge", "Wedge clay for Friday's class", "Mai"),
  task("glaze", "Mix a test batch of celadon", "Ines"),
  task("order", "Order cobalt oxide", "Ines"),
  task("bisque", "Load the bisque kiln", "Tom", true),
].join("")}</ul>`;

const booking = `${`<header class="bar" data-truth="bar"><strong data-truth="brand">Wheel classes</strong></header>`}
  <div class="classes" data-truth="classes">${[
    ["Tue", "Beginners", "4 places left"],
    ["Thu", "Throwing tall", "1 place left"],
    ["Sat", "Open studio", "9 places left"],
  ]
    .map(([d, n, p]) => `<div class="card pad row" data-truth="class-${d}"><strong data-truth="day-${d}">${d}</strong><span data-truth="kind-${d}">${n}</span><span class="dim" data-truth="left-${d}">${p}</span></div>`)
    .join("")}</div>`;
const bookingClosed = () => `${booking}<button class="main float" data-tc-key="book" data-go data-truth="book">Book a class</button>`;
const bookingOpen = () => `${booking}<div class="scrim"></div><div class="dialog" role="dialog" aria-label="Book a class" data-tc-key="book" data-truth="book">
  <h2>Book a class</h2><label>Your name<input type="text" value="Priya Raman"></label><label>Class<select><option>Throwing tall</option><option>Beginners</option></select></label>
  <div class="row"><button class="quiet" data-go>Cancel</button><button class="main" data-go>Book</button></div></div>`;

const settings = () => `<header class="bar"><strong>Account</strong></header><div class="settings">
  <label class="row">Email me when a kiln opens<input type="checkbox" checked></label>
  <label class="row">Show prices with tax<input type="checkbox"></label>
  <label class="row">Language<select><option>English</option></select></label><p class="dim">Signed in since March.</p><button class="quiet" data-go>Sign out</button></div>`;

/** A repeatable shuffle, so timings and tests see the same view every time. */
export function shuffled<T>(items: T[], seed = 7): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const tiles = Array.from({ length: 330 }, (_, i) => i);
const tile = (i: number) =>
  `<div class="tile" style="--h:${(i * 47) % 360}" data-truth="tile-${i}"><b data-truth="n-${i}">${i + 100}</b><i data-truth="c-${i}">${["ash", "tin", "iron", "salt"][i % 4]}</i></div>`;

export const scenarios: Scenario[] = [
  { id: "gallery", name: "Gallery to detail", note: "Different markup, sizes and layout on each side. No keys.", from: gallery, to: detail },
  { id: "table", name: "Table to cards", note: "Rows become cards in a new order. Edit, Paid and Ember bowl all repeat, so text alone can't tell them apart.", from: table, to: cards },
  { id: "tasks", name: "Edited list", note: "Jobs are reworded, reordered, added, removed and reassigned at once.", from: tasks, to: tasksLater },
  { id: "dialog", name: "Button to dialog", note: "Nothing links these but a shared data-tc-key. Take it away and the dialog fades in.", from: bookingClosed, to: bookingOpen },
  { id: "unrelated", name: "Unrelated views", note: "Two views with nothing in common. The right answer is to pair almost nothing.", from: tasks, to: settings },
  { id: "tiles", name: "1,000 nodes", note: "330 tiles of three nodes each, shuffled.", from: () => `<div class="tiles">${tiles.map(tile).join("")}</div>`, to: () => `<div class="tiles">${shuffled(tiles).map(tile).join("")}</div>` },
];

export function render(scenario: Scenario, side: "from" | "to"): HTMLElement {
  const view = document.createElement("div");
  view.className = "view";
  view.innerHTML = scenario[side]();
  return view;
}
