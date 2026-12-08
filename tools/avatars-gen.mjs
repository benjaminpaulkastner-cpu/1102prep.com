// Run node tools/avatars-gen.mjs from the repository root.
// IDs are stored in Firebase. Never recycle them, even after retiring a picture.
// Each row contains id, accessible name, category, JPEG sheet and zero-based cell.
import fs from 'node:fs';
import assert from 'node:assert/strict';

const rows = [
  ["old-glory","Old Glory","Red, white & blue","liberty",3],
  ["bald-eagle","Bald Eagle","Red, white & blue","liberty",0],
  ["uncle-sam","Uncle Sam Cat","Red, white & blue","liberty",1],
  ["top-hat","Star-Spangled Hat","Red, white & blue","america",0],
  ["liberty-torch","Liberty Torch","Red, white & blue","america",1],
  ["lady-liberty","Lady Liberty","Red, white & blue","liberty",2],
  ["liberty-bell","Liberty Bell","Red, white & blue","liberty",4],
  ["capitol-dome","Capitol Dome","Red, white & blue","liberty",5],
  ["fireworks","Fireworks","Red, white & blue","liberty",8],
  ["gold-star","Gold Star","Red, white & blue","america",2],
  ["liberty-pup","Liberty Pup","Red, white & blue","liberty",7],
  ["flag-heart","Star-Spangled Heart","Red, white & blue","america",3],
  ["bison","Bison","Red, white & blue","liberty",6],
  ["soaring-eagle","Soaring Eagle","Red, white & blue","america",6],
  ["i-voted","I Voted","Red, white & blue","america",7],
  ["patriot-shades","Star-Spangled Shades","Red, white & blue","america",8],
  ["sparkler","Sparkler","Red, white & blue","essentials",1],
  ["coffee-1102","1102 Coffee","At the office","contracting",0],
  ["calculator","Calculator","At the office","contracting",4],
  ["warrant","The Warrant","At the office","essentials",7],
  ["far-binder","FAR Binder","At the office","contracting",1],
  ["checklist","Checklist","At the office","essentials",8],
  ["market-research","Market Research","At the office","awards",0],
  ["piggy-bank","Piggy Bank","At the office","awards",1],
  ["money-bag","Money Bag","At the office","awards",2],
  ["sept-30","Sept 30","At the office","contracting",3],
  ["hourglass","Hourglass","At the office","awards",3],
  ["one-minute-to-midnight","11:59 PM","At the office","awards",4],
  ["signature","Signature","At the office","awards",5],
  ["handshake","Handshake","At the office","awards",6],
  ["trophy","Trophy","At the office","contracting",8],
  ["best-value","Best Value","At the office","awards",7],
  ["lpta","LPTA","At the office","awards",8],
  ["sole-source","Sole Source","At the office","specialists",0],
  ["inbox-infinity","Inbox Infinity","At the office","specialists",1],
  ["corporate-cat","Corporate Cat","Animals at work","team",0],
  ["bow-tie-pup","Bow Tie Pup","Animals at work","team",1],
  ["wise-owl","Wise Owl","Animals at work","team",2],
  ["penguin-tux","Penguin in a Tux","Animals at work","team",7],
  ["sloth-coffee","Sloth on Coffee","Animals at work","team",3],
  ["no-prob-llama","No Prob-llama","Animals at work","specialists",2],
  ["sly-fox","Sly Fox","Animals at work","team",4],
  ["trash-panda","Trash Panda","Animals at work","team",5],
  ["hard-hat-bear","Hard Hat Bear","Animals at work","specialists",3],
  ["help-desk-bunny","Help Desk Bunny","Animals at work","team",6],
  ["hedgehog","Hedgehog","Animals at work","specialists",4],
  ["monocle-frog","Monocle Frog","Animals at work","specialists",5],
  ["clipboard-duck","Clipboard Duck","Animals at work","specialists",6],
  ["the-goat","The G.O.A.T.","Animals at work","specialists",7],
  ["the-negotiator","The Negotiator","Animals at work","team",8],
  ["slow-and-steady","Slow and Steady","Animals at work","specialists",8],
  ["multitasker","The Multitasker","Animals at work","executives",0],
  ["busy-bee","Busy Bee","Animals at work","executives",1],
  ["year-end-squirrel","Year-End Squirrel","Animals at work","contracting",7],
  ["panda","Panda","Animals at work","executives",2],
  ["koala","Koala","Animals at work","executives",3],
  ["lead-lion","Lead Lion","Animals at work","executives",4],
  ["unicorn","Unicorn","Animals at work","executives",5],
  ["tie-rex","Tie Rex","Animals at work","executives",6],
  ["robot","Robot","Just for fun","executives",7],
  ["alien","Alien","Just for fun","executives",8],
  ["astronaut","Astronaut","Just for fun","costumes",0],
  ["ninja","Ninja","Just for fun","costumes",1],
  ["pirate","Pirate","Just for fun","costumes",2],
  ["wizard","Wizard","Just for fun","costumes",3],
  ["knight","Knight","Just for fun","costumes",4],
  ["superhero","Superhero","Just for fun","costumes",5],
  ["boo","Boo!","Just for fun","costumes",6],
  ["dragon","Dragon","Just for fun","costumes",7],
  ["disco-ball","Disco Ball","Just for fun","costumes",8],
  ["boombox","Boombox","Just for fun","arcade",0],
  ["mixtape","Mixtape","Just for fun","arcade",1],
  ["vinyl","Vinyl","Just for fun","arcade",2],
  ["gamer","Gamer","Just for fun","arcade",3],
  ["pixel-heart","Pixel Heart","Just for fun","arcade",4],
  ["rocket","Rocket","Just for fun","arcade",5],
  ["taco-tuesday","Taco Tuesday","Just for fun","arcade",6],
  ["donut","Donut","Just for fun","arcade",7],
  ["pizza","Pizza","Just for fun","arcade",8],
  ["cool-cactus","Cool Cactus","Just for fun","people",0],
  ["rubber-duck","Rubber Duck","Just for fun","people",1],
  ["1102-cat","1102 Cat","At the office","contracting",2],
  ["spreadsheet-pro","Spreadsheet Pro","People","people",2],
  ["dad-joke","Dad Joke","People","people",3],
  ["help-desk-hero","Help Desk Hero","People","people",4],
  ["curly","Curly","People","people",5],
  ["beanie-beard","Beanie and Beard","People","people",6],
  ["bow-tie","Bow Tie","People","people",7],
  ["analyst","The Analyst","People","people",8],
  ["business-in-front","Business in Front","People","mullet",0],
  ["site-visit","Site Visit Beaver","Animals at work","contracting",6],
  ["gold-braids","Gold Braids","People","portraits",0],
  ["red-tie","Red Tie","People","portraits",1],
  ["twin-puffs","Twin Puffs","People","portraits",2],
  ["weekend-locs","Weekend Locs","People","portraits",3],
  ["silver-curls","Silver Curls","People","portraits",4],
  ["the-mentor","The Mentor","People","portraits",5],
  ["lavender-hijab","Lavender Hijab","People","portraits",6],
  ["the-strategist","The Strategist","People","portraits",7],
  ["copper-ponytail","Copper Ponytail","People","portraits",8],
];

const retiredRows = [
  ["apple-pie","Apple Pie","Red, white & blue","america",4],
  ["ballpark-frank","Ballpark Frank","Red, white & blue","america",5],
  ["baseball","Baseball","Red, white & blue","essentials",0],
  ["gavel","The Gavel","At the office","essentials",2],
  ["approved","Approved!","At the office","contracting",5],
  ["red-tape","Red Tape Cutter","At the office","essentials",3],
  ["red-stapler","Red Stapler","At the office","essentials",4],
  ["paper-clip","Paper Clip","At the office","essentials",5],
  ["briefcase","Briefcase","At the office","essentials",6],
];

// Keep retired choices visible to players in existing lobbies.
const retired = [
  {
    "id": "bunting",
    "name": "Bunting",
    "group": "Red, white & blue",
    "svg": "<rect width=\"64\" height=\"64\" fill=\"#f4f6f9\"/><path d=\"M8 22 A24 24 0 0 0 56 22 Z\" fill=\"#c8102e\"/><path d=\"M14 22 A18 18 0 0 0 50 22 Z\" fill=\"#fff\"/><path d=\"M20 22 A12 12 0 0 0 44 22 Z\" fill=\"#c8102e\"/><path d=\"M26 22 A6 6 0 0 0 38 22 Z\" fill=\"#fff\"/><rect x=\"6\" y=\"15\" width=\"52\" height=\"9\" rx=\"2\" fill=\"#0a3161\"/><polygon points=\"14,16.9 14.64,18.62 16.47,18.7 15.04,19.84 15.53,21.6 14,20.59 12.47,21.6 12.96,19.84 11.53,18.7 13.36,18.62\" fill=\"#fff\"/><polygon points=\"23,16.9 23.64,18.62 25.47,18.7 24.04,19.84 24.53,21.6 23,20.59 21.47,21.6 21.96,19.84 20.53,18.7 22.36,18.62\" fill=\"#fff\"/><polygon points=\"32,16.9 32.64,18.62 34.47,18.7 33.04,19.84 33.53,21.6 32,20.59 30.47,21.6 30.96,19.84 29.53,18.7 31.36,18.62\" fill=\"#fff\"/><polygon points=\"41,16.9 41.64,18.62 43.47,18.7 42.04,19.84 42.53,21.6 41,20.59 39.47,21.6 39.96,19.84 38.53,18.7 40.36,18.62\" fill=\"#fff\"/><polygon points=\"50,16.9 50.64,18.62 52.47,18.7 51.04,19.84 51.53,21.6 50,20.59 48.47,21.6 48.96,19.84 47.53,18.7 49.36,18.62\" fill=\"#fff\"/><circle cx=\"32\" cy=\"26\" r=\"3.2\" fill=\"#0a3161\"/><polygon points=\"32,23.8 32.54,25.25 34.09,25.32 32.88,26.29 33.29,27.78 32,26.92 30.71,27.78 31.12,26.29 29.91,25.32 31.46,25.25\" fill=\"#fff\"/>"
  },
  {
    "id": "plain-profile",
    "name": "Plain Profile",
    "group": "People",
    "svg": "<rect width=\"64\" height=\"64\" fill=\"#d5dbe1\"/><circle cx=\"32\" cy=\"25\" r=\"11.6\" fill=\"#fff\"/><path d=\"M9 64 C11 47 21 40.6 32 40.6 C43 40.6 53 47 55 64 Z\" fill=\"#fff\"/>"
  }
];
const ids = new Set(retired.map(a => a.id));
const cells = new Set();
function makeAvatar([id, name, group, sheet, cell]) {
  assert(/^[a-z0-9-]{2,24}$/.test(id) && !ids.has(id), id);
  ids.add(id);
  const side = sheet === 'mullet' ? 1 : 3;
  assert(fs.existsSync(new URL('../avatars/' + sheet + '.jpg', import.meta.url)), sheet);
  assert(Number.isInteger(cell) && cell >= 0 && cell < side ** 2);
  assert(!cells.has(sheet + ':' + cell), id);
  cells.add(sheet + ':' + cell);
  // The game clips the 64-unit SVG to a circle. Inset the artwork past
  // the white gutters and give each portrait a consistent navy edge.
  const size = 68;
  const x = -2 - (cell % side) * size;
  const y = -2 - Math.floor(cell / side) * size;
  const svg = `<image href="/avatars/${sheet}.jpg" x="${x}" y="${y}" width="${side*size}" height="${side*size}"/><circle cx="32" cy="32" r="31.25" fill="none" stroke="#0b1937" stroke-width="1.5"/>`;
  return {id, name, group, svg};
}
const avatars = rows.map(makeAvatar);
retired.push(...retiredRows.map(makeAvatar));
assert.equal(avatars.length, 100);
const out = '/* Generated by tools/avatars-gen.mjs. Stored IDs must remain stable. */\n' +
  'window.LIVE_AVATARS = [\n' + avatars.map(a => JSON.stringify(a)).join(',\n') + '\n];\n' +
  'window.RETIRED_AVATARS = ' + JSON.stringify(retired) + ';\n';
fs.writeFileSync(process.argv[2] || new URL('../avatars.js', import.meta.url), out);
