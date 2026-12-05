export const MAP_W = 2400;
export const MAP_H = 1200;
export const TILE_SIZE = 8;
export const GRID_W = MAP_W / TILE_SIZE; // 300
export const GRID_H = MAP_H / TILE_SIZE; // 150
export const TOTAL_TILES = GRID_W * GRID_H; // 45,000
export const LAT_MAX = 84;
export const LAT_MIN = -58;
export const LAT_SPAN = LAT_MAX - LAT_MIN; // 142
export const PEACE_ERA_SECONDS = 75;
export const FORT_RADIUS = 22;

export interface TechSector {
  id: string;
  name: string;
}

export interface TechNode {
  id: string;
  sector: string;
  col: number;
  row: number;
  name: string;
  cost: number;
  rpCost: number;
  time: number;
  reqs: string[];
  desc: string;
}

export interface FormableDef {
  id: string;
  name: string;
  color: { r: number; g: number; b: number };
  countries: string[];
  buffDesc: string;
  bonuses: Record<string, number>;
}

export interface IdeologyDef {
  id: string;
  name: string;
  color: string;
  effects: string;
  factoryMult: number;
  moneyMult: number;
  attackMult: number;
  defenseMult: number;
  manpowerMult: number;
  infCostMult: number;
  upkeepMult: number;
  justifyTime: number;
}

export interface FocusNode {
  id: string;
  ideology: string;
  col: number;
  row: number;
  name: string;
  time: number;
  reqs: string[];
  desc: string;
}

export type UnitType = 'infantry' | 'armor' | 'warship' | 'submarine' | 'fighter' | 'bomber';
export type BuildingType = 'city' | 'factory' | 'lab' | 'fort' | 'port' | 'airbase' | 'silo';

export const TECH_SECTORS: TechSector[] = [
  { id: 'military', name: 'Military & Doctrine' },
  { id: 'air_strat', name: 'Air, Missiles & Nuclear' },
  { id: 'naval', name: 'Naval & Port Ops' },
  { id: 'factory', name: 'Factory & Capacity' },
  { id: 'economic', name: 'Economic & Research' },
];

export const TECH_TREE: TechNode[] = [
  { id: 'mil_inf1', sector: 'military', col: 0, row: 0, name: 'Infantry Weapons I', cost: 90, rpCost: 0, time: 7, reqs: [], desc: '+15% Division Attack & Defense across all units.' },
  { id: 'mil_mech', sector: 'military', col: 1, row: 0, name: 'Light Tanks & Mechanization', cost: 160, rpCost: 25, time: 9, reqs: ['mil_inf1'], desc: 'Unlocks Tank production & Armored Divisions.' },
  { id: 'mil_arm2', sector: 'military', col: 2, row: 0, name: 'Heavy Armor Doctrine', cost: 260, rpCost: 65, time: 12, reqs: ['mil_mech'], desc: '+20% Armor Attack and +25% Armor max HP.' },
  { id: 'mil_comb', sector: 'military', col: 3, row: 0, name: 'Combined Arms Mastery', cost: 380, rpCost: 115, time: 14, reqs: ['mil_arm2'], desc: '+15% Attack & Defense for all Infantry & Armor.' },
  { id: 'mil_mbt', sector: 'military', col: 4, row: 0, name: 'Main Battle Tanks', cost: 490, rpCost: 165, time: 16, reqs: ['mil_comb'], desc: '+30% Armor Attack, +25% Armor HP & +15% Speed.' },
  { id: 'mil_reactive', sector: 'military', col: 5, row: 0, name: 'Reactive Armor & ATGMs', cost: 620, rpCost: 225, time: 18, reqs: ['mil_mbt'], desc: '+25% Armor Attack & +25% Armor max HP.' },

  { id: 'mil_mob', sector: 'military', col: 0, row: 1, name: 'Mobile Warfare', cost: 95, rpCost: 0, time: 7, reqs: [], desc: '+20% Land Division movement speed.' },
  { id: 'mil_front', sector: 'military', col: 1, row: 1, name: 'Operational Frontlines', cost: 175, rpCost: 30, time: 10, reqs: ['mil_mob'], desc: '+20% frontline planning & border-pushing bonus.' },
  { id: 'mil_enc', sector: 'military', col: 2, row: 1, name: 'Deep Encirclement', cost: 270, rpCost: 70, time: 12, reqs: ['mil_front'], desc: '+50% attrition vs encircled foes & +15% breakthrough.' },
  { id: 'mil_log', sector: 'military', col: 3, row: 1, name: 'Field Logistics', cost: 350, rpCost: 105, time: 13, reqs: ['mil_enc'], desc: '-20% Army Money Upkeep & +25% division reinforcement.' },
  { id: 'mil_shock', sector: 'military', col: 4, row: 1, name: 'Shock & Awe Doctrine', cost: 470, rpCost: 160, time: 16, reqs: ['mil_log'], desc: '+20% All Division Attack & +25% Frontline push power.' },
  { id: 'mil_blitz_doc', sector: 'military', col: 5, row: 1, name: 'Hyper-Maneuver Warfare', cost: 600, rpCost: 220, time: 18, reqs: ['mil_shock'], desc: '+20% Division Speed & +20% All Division Attack.' },

  { id: 'mil_arty', sector: 'military', col: 1, row: 2, name: 'Rocket Artillery', cost: 120, rpCost: 15, time: 8, reqs: ['mil_inf1'], desc: '+15% Infantry Attack & +25% Fortress siege power.' },
  { id: 'mil_elite', sector: 'military', col: 2, row: 2, name: 'Special Forces Corps', cost: 220, rpCost: 50, time: 11, reqs: ['mil_arty'], desc: '+20% Infantry Defense & +25% Reinforcement speed.' },
  { id: 'mil_anti_tank', sector: 'military', col: 3, row: 2, name: 'Anti-Tank Infantry', cost: 320, rpCost: 95, time: 13, reqs: ['mil_elite'], desc: '+20% Infantry Attack & +20% Infantry Defense.' },
  { id: 'mil_exo', sector: 'military', col: 4, row: 2, name: 'Powered Assault Infantry', cost: 450, rpCost: 150, time: 15, reqs: ['mil_anti_tank'], desc: '+25% Infantry Attack/Defense & +15% Division Speed.' },

  { id: 'mil_bunker', sector: 'military', col: 0, row: 3, name: 'Reinforced Bunkers', cost: 95, rpCost: 0, time: 7, reqs: [], desc: '+15% All Defense & +25% Fortress defense strength.' },
  { id: 'mil_aa', sector: 'military', col: 1, row: 3, name: 'Radar AA Networks', cost: 185, rpCost: 35, time: 10, reqs: ['mil_bunker'], desc: '+15% Defense & -35% Enemy Air/Missile blast damage.' },
  { id: 'mil_citadel', sector: 'military', col: 2, row: 3, name: 'Subterranean Citadels', cost: 310, rpCost: 90, time: 13, reqs: ['mil_aa'], desc: '+20% Defense & -20% Army Money Upkeep.' },

  { id: 'air_1', sector: 'air_strat', col: 0, row: 0, name: 'Propeller Fighters & Airbases', cost: 110, rpCost: 0, time: 7, reqs: [], desc: 'Unlocks Airbases, Fighter Wings & Bomber Wings.' },
  { id: 'air_2', sector: 'air_strat', col: 1, row: 0, name: 'Jet Propulsion', cost: 190, rpCost: 40, time: 10, reqs: ['air_1'], desc: '+35% Air Wing speed & +25% Fighter interception attack.' },
  { id: 'air_3', sector: 'air_strat', col: 2, row: 0, name: 'Close Air Support', cost: 300, rpCost: 85, time: 12, reqs: ['air_2'], desc: '+40% Bomber ground-strike damage & +30% Anti-Fort power.' },
  { id: 'air_4', sector: 'air_strat', col: 3, row: 0, name: 'Stealth Strike Craft', cost: 440, rpCost: 145, time: 15, reqs: ['air_3'], desc: '+35% Air Wing HP, +25% Air Attack & -50% AA damage.' },
  { id: 'air_5', sector: 'air_strat', col: 4, row: 0, name: '5th-Gen Air Dominance', cost: 580, rpCost: 210, time: 17, reqs: ['air_4'], desc: '+35% Air Attack, +30% Air Speed & +30% Air Wing HP.' },

  { id: 'mis_1', sector: 'air_strat', col: 0, row: 1, name: 'Ballistic Rocketry', cost: 135, rpCost: 20, time: 8, reqs: [], desc: 'Unlocks Missile Silos & Tactical Ballistic Missiles.' },
  { id: 'mis_2', sector: 'air_strat', col: 1, row: 1, name: 'Cruise & ICBM Guidance', cost: 240, rpCost: 60, time: 11, reqs: ['mis_1'], desc: '+75% Missile range, +30% blast damage & Silo air defense.' },
  { id: 'nuk_1', sector: 'air_strat', col: 2, row: 1, name: 'Atomic Fission Program', cost: 380, rpCost: 125, time: 14, reqs: ['mis_2'], desc: 'Unlocks Nuclear Warheads & Silo passive enrichment.' },
  { id: 'nuk_2', sector: 'air_strat', col: 3, row: 1, name: 'Thermonuclear ICBMs', cost: 540, rpCost: 205, time: 16, reqs: ['nuk_1'], desc: 'Global ICBM strike range, +50% nuke radius & unstoppable hits.' },
  { id: 'nuk_3', sector: 'air_strat', col: 4, row: 1, name: 'MIRV Orbital Warheads', cost: 720, rpCost: 280, time: 19, reqs: ['nuk_2'], desc: '+50% Missile/Nuke Damage, +40% Nuke Radius & +20% Air Atk.' },

  { id: 'air_radar', sector: 'air_strat', col: 0, row: 2, name: 'Early Warning Radar', cost: 95, rpCost: 0, time: 7, reqs: [], desc: '+20% Air Attack & -25% AA damage taken by your planes.' },
  { id: 'air_airlift', sector: 'air_strat', col: 1, row: 2, name: 'Strategic Airlift Fleet', cost: 190, rpCost: 40, time: 10, reqs: ['air_radar'], desc: '+25% Division Reinforcement Rate & +15% Land Speed.' },
  { id: 'air_drone', sector: 'air_strat', col: 2, row: 2, name: 'Strike & Recon UAVs', cost: 310, rpCost: 95, time: 13, reqs: ['air_airlift'], desc: '+25% Bomber ground-strike damage & +15% Frontline bonus.' },

  { id: 'nav_embark', sector: 'naval', col: 0, row: 0, name: 'Coastal Embarkation', cost: 85, rpCost: 0, time: 7, reqs: [], desc: '+30% Transport ship speed & +35% faster embarkation.' },
  { id: 'nav_port', sector: 'naval', col: 1, row: 0, name: 'Port Movement Doctrine', cost: 150, rpCost: 25, time: 9, reqs: ['nav_embark'], desc: '+35% Port/Sea-lane movement & -30% amphibious landing penalty.' },
  { id: 'nav_amp', sector: 'naval', col: 2, row: 0, name: 'Landing Craft & Mulberry', cost: 245, rpCost: 65, time: 12, reqs: ['nav_port'], desc: '+40% beachhead capture speed & +40% Transport hull armor.' },
  { id: 'nav_carrier', sector: 'naval', col: 3, row: 0, name: 'Carrier Strike Groups', cost: 360, rpCost: 110, time: 14, reqs: ['nav_amp'], desc: '+25% Shore Bombardment & +15% Warship & Air Wing attack.' },
  { id: 'nav_supercarrier', sector: 'naval', col: 4, row: 0, name: 'Nuclear Supercarriers', cost: 520, rpCost: 180, time: 16, reqs: ['nav_carrier'], desc: '+30% Warship Attack/HP & +25% Air Wing Attack.' },

  { id: 'nav_hull', sector: 'naval', col: 0, row: 1, name: 'Naval Dockyards', cost: 100, rpCost: 0, time: 7, reqs: [], desc: '+20% Warship & Submarine HP and +15% fleet speed.' },
  { id: 'nav_sub', sector: 'naval', col: 1, row: 1, name: 'Wolfpack Raiding', cost: 170, rpCost: 35, time: 10, reqs: ['nav_hull'], desc: '+35% Submarine attack vs Transports & improved stealth.' },
  { id: 'nav_asw', sector: 'naval', col: 2, row: 1, name: 'Destroyer Escorts & Sonar', cost: 210, rpCost: 50, time: 11, reqs: ['nav_hull'], desc: '+40% Sub detection, +25% Warship attack & shore bombardment.' },
  { id: 'nav_blue', sector: 'naval', col: 3, row: 1, name: 'Blue-Water Hegemony', cost: 360, rpCost: 115, time: 14, reqs: ['nav_asw', 'nav_sub'], desc: '+25% all Naval Attack/HP & overseas Port supply projection.' },
  { id: 'nav_nucsub', sector: 'naval', col: 4, row: 1, name: 'Nuclear Submarines', cost: 480, rpCost: 165, time: 16, reqs: ['nav_blue'], desc: '+40% Submarine Attack & +30% Naval Fleet speed.' },

  { id: 'nav_convoy', sector: 'naval', col: 0, row: 2, name: 'Merchant Convoy Escorts', cost: 90, rpCost: 0, time: 7, reqs: [], desc: '+15% Money Income & +25% Transport Speed.' },
  { id: 'nav_blockade', sector: 'naval', col: 1, row: 2, name: 'Maritime Trade Supremacy', cost: 195, rpCost: 40, time: 10, reqs: ['nav_convoy'], desc: '+25% Warship Attack & +20% Consumer Goods output.' },
  { id: 'nav_deepport', sector: 'naval', col: 2, row: 2, name: 'Deepwater Megaports', cost: 320, rpCost: 95, time: 13, reqs: ['nav_blockade'], desc: '+35% Port movement speed & +25% Fleet max HP.' },

  { id: 'fac_zone1', sector: 'factory', col: 0, row: 0, name: 'Industrial Zoning I', cost: 100, rpCost: 0, time: 7, reqs: [], desc: '+1 Max Factory Slot per City & +10% Factory output.' },
  { id: 'fac_zone2', sector: 'factory', col: 1, row: 0, name: 'Industrial Zoning II', cost: 180, rpCost: 30, time: 10, reqs: ['fac_zone1'], desc: '+2 Max Factory Slots per City & +1 Max City limit.' },
  { id: 'fac_mega', sector: 'factory', col: 2, row: 0, name: 'Metropolitan Megacomplex', cost: 290, rpCost: 75, time: 12, reqs: ['fac_zone2'], desc: '+3 Max Factory Slots per City & +2 Max Cities.' },
  { id: 'fac_auto', sector: 'factory', col: 3, row: 0, name: 'Automated Robotics', cost: 390, rpCost: 120, time: 14, reqs: ['fac_mega'], desc: '+35% Factory output & 25% faster building construction.' },
  { id: 'fac_cyber', sector: 'factory', col: 4, row: 0, name: 'Cybernetic Megafactories', cost: 520, rpCost: 180, time: 16, reqs: ['fac_auto'], desc: '+40% Factory output & +3 Factory Slots per City.' },

  { id: 'fac_conc', sector: 'factory', col: 0, row: 1, name: 'Concentrated Industry', cost: 95, rpCost: 0, time: 7, reqs: [], desc: '+20% Factory output across Gov $, Goods & Military.' },
  { id: 'fac_mass', sector: 'factory', col: 1, row: 1, name: 'Mass Assembly Lines', cost: 170, rpCost: 30, time: 10, reqs: ['fac_conc'], desc: '+20% Military output & -15% Consumer Goods drain.' },
  { id: 'fac_synth', sector: 'factory', col: 2, row: 1, name: 'Synthetic Logistics', cost: 270, rpCost: 70, time: 12, reqs: ['fac_mass'], desc: '+25% Factory output & +20% reinforcement efficiency.' },
  { id: 'fac_grid', sector: 'factory', col: 3, row: 1, name: 'National Resource Grid', cost: 380, rpCost: 120, time: 14, reqs: ['fac_synth'], desc: '+30% Manpower recovery & +20% Military Equipment output.' },

  { id: 'fac_steel', sector: 'factory', col: 0, row: 2, name: 'High-Grade Steel Mills', cost: 90, rpCost: 0, time: 7, reqs: [], desc: '+15% Military Equipment output & +15% Armor max HP.' },
  { id: 'fac_power', sector: 'factory', col: 1, row: 2, name: 'National Power Grid', cost: 185, rpCost: 35, time: 10, reqs: ['fac_steel'], desc: '+20% Factory output & +1 Max Factory Slot per City.' },
  { id: 'fac_fusion', sector: 'factory', col: 2, row: 2, name: 'Fusion Reactor Plants', cost: 330, rpCost: 100, time: 13, reqs: ['fac_power'], desc: '+35% Factory output & +2 Max Cities per Country.' },
  { id: 'fac_nano', sector: 'factory', col: 3, row: 2, name: 'Nanofabrication Foundries', cost: 490, rpCost: 175, time: 16, reqs: ['fac_fusion'], desc: '+30% Military output & 25% faster building construction.' },

  { id: 'eco_tax', sector: 'economic', col: 0, row: 0, name: 'Taxation Bureau', cost: 85, rpCost: 0, time: 7, reqs: [], desc: '+20% Money income from Cities & Territory taxes.' },
  { id: 'eco_bank', sector: 'economic', col: 1, row: 0, name: 'Central Reserve Bank', cost: 160, rpCost: 25, time: 9, reqs: ['eco_tax'], desc: '+25% Gov Power ($) yield & -15% Building & Army upkeep.' },
  { id: 'eco_trade', sector: 'economic', col: 2, row: 0, name: 'Global Trade Networks', cost: 260, rpCost: 65, time: 12, reqs: ['eco_bank'], desc: '+25% Money & Consumer Goods across all factories.' },
  { id: 'eco_sovereign', sector: 'economic', col: 3, row: 0, name: 'Sovereign Reserve Standard', cost: 400, rpCost: 125, time: 14, reqs: ['eco_trade'], desc: '+30% Money Income & -20% Army & Fleet upkeep.' },

  { id: 'eco_acad', sector: 'economic', col: 0, row: 1, name: 'National Academies', cost: 90, rpCost: 0, time: 7, reqs: [], desc: '+0.6 RP/s base Research Points & +15% Research Speed.' },
  { id: 'eco_labs', sector: 'economic', col: 1, row: 1, name: 'Applied Research Grants', cost: 165, rpCost: 30, time: 9, reqs: ['eco_acad'], desc: '+50% Research Points generated per Lab & +20% speed.' },
  { id: 'eco_comp', sector: 'economic', col: 2, row: 1, name: 'Computing Engines', cost: 280, rpCost: 75, time: 12, reqs: ['eco_labs'], desc: '+100% Lab RP generation & +35% Research Speed.' },
  { id: 'eco_quantum', sector: 'economic', col: 3, row: 1, name: 'Quantum Supercomputers', cost: 430, rpCost: 140, time: 15, reqs: ['eco_comp'], desc: '+125% Lab RP generation & +45% Research Speed.' },

  { id: 'eco_bonds', sector: 'economic', col: 0, row: 2, name: 'Treasury War Bonds', cost: 85, rpCost: 0, time: 7, reqs: [], desc: '+15% Gov Power ($) & +15% National Money Income.' },
  { id: 'eco_central', sector: 'economic', col: 1, row: 2, name: 'Global Clearing House', cost: 190, rpCost: 40, time: 10, reqs: ['eco_bonds'], desc: '+25% Money Income & -15% Army & Building upkeep.' },
  { id: 'eco_ai', sector: 'economic', col: 2, row: 2, name: 'Predictive Logistics AI', cost: 310, rpCost: 95, time: 13, reqs: ['eco_central'], desc: '+30% Research Speed & +0.8 RP/s base Research Points.' },
  { id: 'eco_singularity', sector: 'economic', col: 3, row: 2, name: 'Strategic Singularity', cost: 500, rpCost: 185, time: 16, reqs: ['eco_ai'], desc: '+2.0 RP/s base & +40% Lab Research Point generation.' },
];

export const FORMABLES: FormableDef[] = [
  { id: 'soviet_union', name: 'Soviet Union', color: { r: 196, g: 38, b: 42 }, countries: ['Russia', 'Ukraine', 'Belarus', 'Kazakhstan', 'Uzbekistan', 'Turkmenistan', 'Kyrgyzstan', 'Tajikistan', 'Georgia', 'Armenia', 'Azerbaijan', 'Moldova', 'Estonia', 'Latvia', 'Lithuania'], buffDesc: '+20% All Attack · +25% Manpower · +2 Factory Slots/City · +15% Factory Output', bonuses: { atk: 0.20, manpower: 0.25, slotsPerCity: 2, factory: 0.15 } },
  { id: 'ottoman_empire', name: 'Ottoman Empire', color: { r: 24, g: 146, b: 96 }, countries: ['Turkey', 'Syria', 'Iraq', 'Jordan', 'Lebanon', 'Israel', 'Palestine', 'Egypt', 'Greece', 'Bulgaria', 'Macedonia', 'Albania'], buffDesc: '+18% All Attack · +18% Defense · +20% Money & Naval Attack · +1 Max City', bonuses: { atk: 0.18, def: 0.18, money: 0.20, navalAtk: 0.20, maxCities: 1 } },
  { id: 'roman_empire', name: 'Roman Empire', color: { r: 158, g: 32, b: 74 }, countries: ['Italy', 'France', 'Spain', 'Portugal', 'Greece', 'Turkey', 'Egypt', 'Tunisia', 'Morocco', 'Algeria', 'United Kingdom', 'Switzerland', 'Austria', 'Croatia'], buffDesc: '+22% Attack · +20% Core Defense · +25% Factory Output · +2 Max Cities', bonuses: { atk: 0.22, def: 0.20, factory: 0.25, maxCities: 2 } },
  { id: 'european_federation', name: 'European Federation', color: { r: 46, g: 102, b: 204 }, countries: ['France', 'Germany', 'Italy', 'Spain', 'Poland', 'Netherlands', 'Belgium', 'Austria', 'Czechia', 'Sweden', 'Finland', 'Greece', 'Portugal', 'Romania'], buffDesc: '+30% Research Speed · +25% Factory Output · +20% Money · +2 Factory Slots/City', bonuses: { researchSpeed: 0.30, factory: 0.25, money: 0.20, slotsPerCity: 2 } },
  { id: 'nordic_union', name: 'Nordic Union', color: { r: 58, g: 138, b: 198 }, countries: ['Sweden', 'Norway', 'Finland', 'Denmark', 'Iceland'], buffDesc: '+20% Defense · +25% Research Speed · +25% Naval HP · +15% Money', bonuses: { def: 0.20, researchSpeed: 0.25, navalHp: 0.25, money: 0.15 } },
  { id: 'north_american_union', name: 'North American Union', color: { r: 44, g: 126, b: 204 }, countries: ['United States of America', 'Canada', 'Mexico'], buffDesc: '+25% Factory Output · +25% Money · +15% Air & Armor Attack · +1 Factory Slot/City', bonuses: { factory: 0.25, money: 0.25, airAtk: 0.15, armAtk: 0.15, slotsPerCity: 1 } },
  { id: 'arab_caliphate', name: 'Arab Federation', color: { r: 28, g: 152, b: 84 }, countries: ['Saudi Arabia', 'Egypt', 'Iraq', 'Syria', 'Jordan', 'Yemen', 'Oman', 'United Arab Emirates', 'Libya', 'Tunisia', 'Algeria', 'Morocco'], buffDesc: '+25% Manpower · +25% Money Income · +15% Attack · +1 Max City', bonuses: { manpower: 0.25, money: 0.25, atk: 0.15, maxCities: 1 } },
  { id: 'east_asian_empire', name: 'East Asian Union', color: { r: 204, g: 128, b: 34 }, countries: ['China', 'Japan', 'South Korea', 'North Korea', 'Mongolia', 'Taiwan', 'Vietnam'], buffDesc: '+30% Manpower · +25% Factory Output · +15% Naval & Air Attack · +2 Slots/City', bonuses: { manpower: 0.30, factory: 0.25, navalAtk: 0.15, airAtk: 0.15, slotsPerCity: 2 } },
  { id: 'imperial_federation', name: 'Imperial Federation', color: { r: 206, g: 62, b: 84 }, countries: ['United Kingdom', 'Canada', 'Australia', 'New Zealand', 'South Africa', 'India'], buffDesc: '+30% Naval Attack & HP · +25% Money & Factory Output · +15% Air Attack', bonuses: { navalAtk: 0.30, navalHp: 0.30, money: 0.25, factory: 0.25, airAtk: 0.15 } },
  { id: 'gran_colombia', name: 'Gran Colombia', color: { r: 214, g: 162, b: 38 }, countries: ['Colombia', 'Venezuela', 'Ecuador', 'Panama', 'Peru'], buffDesc: '+20% Money · +25% Manpower · +18% Defense · +1 Factory Slot/City', bonuses: { money: 0.20, manpower: 0.25, def: 0.18, slotsPerCity: 1 } },
];

export const IDEOLOGIES: Record<string, IdeologyDef> = {
  democracy: { id: 'democracy', name: 'Democracy', color: '#3b82f6', effects: '+25% Factory Output · +20% Money Income · 6s War Justification', factoryMult: 1.25, moneyMult: 1.20, attackMult: 1.0, defenseMult: 1.05, manpowerMult: 1.0, infCostMult: 1.0, upkeepMult: 1.0, justifyTime: 6 },
  fascism: { id: 'fascism', name: 'Fascism', color: '#d97706', effects: '+20% Division Attack · +15% Manpower · Instant War Justification', factoryMult: 1.0, moneyMult: 0.95, attackMult: 1.20, defenseMult: 1.0, manpowerMult: 1.15, infCostMult: 1.0, upkeepMult: 1.05, justifyTime: 0 },
  communism: { id: 'communism', name: 'Communism', color: '#dc2626', effects: '+30% Manpower Recovery · -25% Infantry Equipment Cost · 3s Justify', factoryMult: 1.08, moneyMult: 0.95, attackMult: 1.05, defenseMult: 1.05, manpowerMult: 1.30, infCostMult: 0.75, upkeepMult: 1.0, justifyTime: 3 },
  non_aligned: { id: 'non_aligned', name: 'Non-Aligned', color: '#8b9bb0', effects: '+25% Core Territory Defense · -20% Factory Upkeep · 3s Justify', factoryMult: 1.0, moneyMult: 1.05, attackMult: 1.0, defenseMult: 1.0, manpowerMult: 1.0, infCostMult: 1.0, upkeepMult: 0.80, justifyTime: 3 },
};

export const IDEOLOGY_FOCUS_TREES: Record<string, FocusNode[]> = {
  democracy: [
    { id: 'dem_charter', ideology: 'democracy', col: 0, row: 0, name: 'Atlantic Charter', time: 10, reqs: [], desc: '+15% Money Income · +10% Factory Output.' },
    { id: 'dem_arsenal', ideology: 'democracy', col: 1, row: 0, name: 'Arsenal of Democracy', time: 12, reqs: ['dem_charter'], desc: '+25% Military Equipment Output · +15% Armor Attack.' },
    { id: 'dem_allied', ideology: 'democracy', col: 2, row: 0, name: 'Allied High Command', time: 14, reqs: ['dem_arsenal'], desc: '+12% All Attack · +1.0 Research Points/s.' },
    { id: 'dem_convoys', ideology: 'democracy', col: 0, row: 1, name: 'Liberty Convoys', time: 10, reqs: [], desc: '+30% Port/Transport Speed · +15% Warship HP.' },
    { id: 'dem_gi', ideology: 'democracy', col: 1, row: 1, name: 'Citizen Mobilization', time: 12, reqs: ['dem_convoys'], desc: '+30% Manpower Recovery · +10% Defense.' },
    { id: 'dem_super', ideology: 'democracy', col: 2, row: 1, name: 'Industrial Superpower', time: 14, reqs: ['dem_gi'], desc: '+2 Factory Slots/City · +20% Consumer Goods.' },
  ],
  fascism: [
    { id: 'fas_rearm', ideology: 'fascism', col: 0, row: 0, name: 'Secret Rearmament', time: 10, reqs: [], desc: '+20% Military Output · +200 Instant Inf Equip.' },
    { id: 'fas_blitz', ideology: 'fascism', col: 1, row: 0, name: 'Blitzkrieg Cadre', time: 12, reqs: ['fas_rearm'], desc: '+20% Armor Attack · +15% Division Speed.' },
    { id: 'fas_hegem', ideology: 'fascism', col: 2, row: 0, name: 'Imperial Hegemony', time: 14, reqs: ['fas_blitz'], desc: '+15% All Attack · +20% Breakthrough.' },
    { id: 'fas_wolf', ideology: 'fascism', col: 0, row: 1, name: 'U-Boat Wolfpacks', time: 10, reqs: [], desc: '+35% Submarine Attack · +20% Transport Speed.' },
    { id: 'fas_total', ideology: 'fascism', col: 1, row: 1, name: 'Total Mobilization', time: 12, reqs: ['fas_wolf'], desc: '+40% Manpower · +15% Factory Output.' },
    { id: 'fas_bastion', ideology: 'fascism', col: 2, row: 1, name: 'Iron Bastion', time: 14, reqs: ['fas_total'], desc: '+25% Core Defense · +1 Factory Slot/City.' },
  ],
  communism: [
    { id: 'com_fiveyr', ideology: 'communism', col: 0, row: 0, name: 'Five-Year Plan', time: 10, reqs: [], desc: '+25% Factory Output · +120 Consumer Goods.' },
    { id: 'com_mech', ideology: 'communism', col: 1, row: 0, name: 'Heavy Industry Drive', time: 12, reqs: ['com_fiveyr'], desc: '+2 Factory Slots/City · +20% Armor HP.' },
    { id: 'com_deep', ideology: 'communism', col: 2, row: 0, name: 'Deep Battle Mastery', time: 14, reqs: ['com_mech'], desc: '+20% Frontline Bonus · +15% All Attack.' },
    { id: 'com_commissar', ideology: 'communism', col: 0, row: 1, name: "People's Commissariat", time: 10, reqs: [], desc: '+35% Manpower · -20% Army Upkeep.' },
    { id: 'com_redfleet', ideology: 'communism', col: 1, row: 1, name: 'Red Banner Fleet', time: 12, reqs: ['com_commissar'], desc: '+25% Warship & Sub HP · +25% Transport Speed.' },
    { id: 'com_science', ideology: 'communism', col: 2, row: 1, name: 'State Science Collective', time: 14, reqs: ['com_redfleet'], desc: '+40% Lab Research Points · +20% Research Speed.' },
  ],
  non_aligned: [
    { id: 'non_crown', ideology: 'non_aligned', col: 0, row: 0, name: 'Sovereign Treasury', time: 10, reqs: [], desc: '+20% Money Income · -20% Army & Building Upkeep.' },
    { id: 'non_urban', ideology: 'non_aligned', col: 1, row: 0, name: 'Royal Urbanization', time: 12, reqs: ['non_crown'], desc: '+2 Max Cities · +1 Factory Slot/City.' },
    { id: 'non_acad', ideology: 'non_aligned', col: 2, row: 0, name: 'Royal Academy', time: 14, reqs: ['non_urban'], desc: '+40% Lab Research Points · +0.8 RP/s base.' },
    { id: 'non_guard', ideology: 'non_aligned', col: 0, row: 1, name: 'Territorial Guard', time: 10, reqs: [], desc: '+25% Core Defense · +15% Infantry Defense.' },
    { id: 'non_marine', ideology: 'non_aligned', col: 1, row: 1, name: 'Grand Merchant Fleet', time: 12, reqs: ['non_guard'], desc: '+25% Warship Attack · +30% Port/Transport Speed.' },
    { id: 'non_imperium', ideology: 'non_aligned', col: 2, row: 1, name: 'Sovereign Imperium', time: 14, reqs: ['non_marine'], desc: '+15% All Attack · +15% Factory Output.' },
  ],
};

export const UNIT_DEFS: Record<UnitType, { id: UnitType; name: string; upkeep: number; domain: string; baseHp: number; speed: number; trainTime: number; costMoney?: number; costMP?: number; costEq?: number }> = {
  infantry: { id: 'infantry', name: 'Infantry Div', upkeep: 0.42, domain: 'land', baseHp: 100, speed: 13.5, trainTime: 4.5 },
  armor: { id: 'armor', name: 'Armored Div', upkeep: 0.90, domain: 'land', baseHp: 140, speed: 22.0, trainTime: 7.0 },
  warship: { id: 'warship', name: 'Warship', upkeep: 1.00, domain: 'sea', baseHp: 185, speed: 30.0, trainTime: 8.5, costMoney: 150, costMP: 400, costEq: 30 },
  submarine: { id: 'submarine', name: 'Submarine', upkeep: 0.70, domain: 'sea', baseHp: 115, speed: 34.0, trainTime: 7.0, costMoney: 115, costMP: 250, costEq: 20 },
  fighter: { id: 'fighter', name: 'Fighter Wing', upkeep: 0.65, domain: 'air', baseHp: 110, speed: 56.0, trainTime: 5.5, costMoney: 135, costMP: 350, costEq: 35 },
  bomber: { id: 'bomber', name: 'Bomber Wing', upkeep: 0.85, domain: 'air', baseHp: 135, speed: 44.0, trainTime: 7.5, costMoney: 165, costMP: 450, costEq: 50 },
};

export const AIR_RANGE_BASE = {
  fighter: 185,
  bomber: 215,
} as const;

export const NATION_EMBLEMS = ['', '★', '♛', '⚔', '✠', '☾', '⚙', '◆', '⚑'] as const;

export const CUSTOM_COLOR_PRESETS: { name: string; hex: string }[] = [
  { name: 'Imperial Red', hex: '#c83232' },
  { name: 'Prussian Blue', hex: '#2e64b4' },
  { name: 'Emerald Empire', hex: '#249464' },
  { name: 'Royal Gold', hex: '#d49a2a' },
  { name: 'Iron Slate', hex: '#5b6e82' },
  { name: 'Byzantine Purple', hex: '#8642a8' },
  { name: 'Crimson Guard', hex: '#a61c34' },
  { name: 'Navy Command', hex: '#1d457a' },
  { name: 'Desert Ochre', hex: '#c27a34' },
  { name: 'Jade Sultanate', hex: '#188878' },
  { name: 'Amber Front', hex: '#d96b27' },
  { name: 'Midnight Teal', hex: '#236e8c' },
];

export const HISTORICAL_IDEOLOGIES: Record<string, string> = {
  'United States of America': 'democracy',
  'United Kingdom': 'democracy',
  France: 'democracy',
  Canada: 'democracy',
  Australia: 'democracy',
  Japan: 'non_aligned',
  Germany: 'fascism',
  Italy: 'fascism',
  Russia: 'communism',
  China: 'communism',
  Philippines: 'democracy',
  Brazil: 'non_aligned',
  Turkey: 'non_aligned',
};

export const MAJOR_PICKS = [
  'United States of America', 'Germany', 'Russia', 'Turkey', 'China',
  'United Kingdom', 'France', 'Japan', 'Italy', 'Brazil',
  'India', 'Poland', 'Spain', 'Canada', 'South Korea',
  'Ukraine', 'Egypt', 'Australia',
];

export const BUILDING_DEFS: Record<BuildingType, { id: BuildingType; name: string; cost: number; buildTime: number; color: string; desc: string; coastalOnly?: boolean }> = {
  city: { id: 'city', name: 'City', cost: 110, buildTime: 12, color: '#f3d27a', desc: '+Slots, +Tax & MP' },
  factory: { id: 'factory', name: 'Factory', cost: 130, buildTime: 10, color: '#4ea8de', desc: 'Gov $, Goods & Military' },
  lab: { id: 'lab', name: 'Research Lab', cost: 170, buildTime: 11, color: '#a78bfa', desc: '+1.5 RP/s & +20% Speed' },
  fort: { id: 'fort', name: 'Fortress', cost: 135, buildTime: 8, color: '#34d399', desc: 'Hardens area vs capture' },
  port: { id: 'port', name: 'Naval Port', cost: 115, buildTime: 8, color: '#38bdf8', desc: 'Fast Embark & -15% Ship Cost', coastalOnly: true },
  airbase: { id: 'airbase', name: 'Airbase', cost: 145, buildTime: 9, color: '#fb923c', desc: '+4 Air Wing Cap & Repair' },
  silo: { id: 'silo', name: 'Missile Silo', cost: 210, buildTime: 11, color: '#f43f5e', desc: 'Launches Missiles & Nukes' },
};

export const CONSCRIPTION_POLICIES = [
  { id: 'volunteer', name: 'Volunteer Forces', conditionDesc: 'Always available', benefits: '+10% Infantry Atk & Def · 100% Factory Output', tradeoffs: 'Standard manpower recovery', manpowerMult: 1.0, infAtkMult: 1.10, infDefMult: 1.10, factoryMult: 1.0, upkeepMult: 1.0, reinfMult: 1.0, mpSurge: 0 },
  { id: 'limited', name: 'Limited Conscription', conditionDesc: '2+ Cities OR At War', benefits: '+50% Manpower Recovery · +5% Reinforce Rate', tradeoffs: '-5% Factory Output · +5% Upkeep', manpowerMult: 1.50, infAtkMult: 1.0, infDefMult: 1.0, factoryMult: 0.95, upkeepMult: 1.05, reinfMult: 1.05, mpSurge: 0 },
  { id: 'mandatory', name: 'Mandatory Drafting', conditionDesc: 'At War OR Manpower < 3,000', benefits: '+125% Manpower · +1,500 Surge (30s CD) · +20% Reinforce', tradeoffs: '-15% Infantry Atk/Def · -10% Factory Output', manpowerMult: 2.25, infAtkMult: 0.85, infDefMult: 0.85, factoryMult: 0.90, upkeepMult: 1.12, reinfMult: 1.20, mpSurge: 1500 },
  { id: 'panic', name: 'Panic Drafting', conditionDesc: 'At War AND Manpower < 2,500', benefits: '+280% Manpower · +4,000 Surge & +40% Reinforce', tradeoffs: '-30% Infantry Atk/Def · -25% Factory Output', manpowerMult: 3.80, infAtkMult: 0.70, infDefMult: 0.70, factoryMult: 0.75, upkeepMult: 1.25, reinfMult: 1.40, mpSurge: 4000 },
  { id: 'elite_cadre', name: 'Elite Standing Cadre', conditionDesc: '4+ Factories & 3+ Unlocked Techs', benefits: '+22% Infantry Atk/Def · +15% Armor Atk · -15% Army Upkeep', tradeoffs: '-20% Manpower Recovery', manpowerMult: 0.80, infAtkMult: 1.22, infDefMult: 1.22, armAtkBonus: 0.15, armyUpkeepMult: 0.85, factoryMult: 1.0, upkeepMult: 1.0, reinfMult: 1.15, mpSurge: 0 },
];

export const ECON_POLICIES = [
  { id: 'balanced', name: 'Balanced Budget', conditionDesc: 'Always available', benefits: '100% Gov Power ($), Goods & Military Output', tradeoffs: 'No emergency surges', govMult: 1.0, goodsMult: 1.0, milMult: 1.0, moneySurge: 0 },
  { id: 'civ_focus', name: 'Civilian Growth', conditionDesc: 'At Peace (No Active Wars)', benefits: '+25% Gov Power ($) & +25% Consumer Goods', tradeoffs: '-15% Military Equipment Output', govMult: 1.25, goodsMult: 1.25, milMult: 0.85, moneySurge: 0 },
  { id: 'war_econ', name: 'War Economy', conditionDesc: 'At War OR Fascism / Communism', benefits: '+30% Military Equipment Output', tradeoffs: '-15% Gov Power ($) · -5% Goods', govMult: 0.85, goodsMult: 0.95, milMult: 1.30, moneySurge: 0 },
  { id: 'war_taxes', name: 'Emergency War Taxes', conditionDesc: 'At War AND Treasury < $350', benefits: '+45% Gov Power ($) · +$240 Cash Surge (30s CD)', tradeoffs: '-20% Goods & Military Equipment Output', govMult: 1.45, goodsMult: 0.80, milMult: 0.80, moneySurge: 240 },
  { id: 'total_mob', name: 'Total Industrialization', conditionDesc: 'At War AND 5+ Built Factories', benefits: '+45% Military Output · +20% All Factory Output', tradeoffs: '-25% Manpower Recovery · -20% Goods', govMult: 0.95, goodsMult: 0.80, milMult: 1.45, factoryBonus: 0.20, manpowerPenalty: 0.75, moneySurge: 0 },
];

export const STATE_POLICIES = [
  { id: 'civil_rule', name: 'Standard Administration', conditionDesc: 'Always available', benefits: 'Steady civil governance & normal upkeep', tradeoffs: 'No special doctrine modifiers', labRpBonus: 0, researchSpeedBonus: 0, upkeepBonus: 1.0, defBonus: 0, atkBonus: 0, speedBonus: 0, moneyBonus: 0, manpowerBonus: 0 },
  { id: 'science_charter', name: 'National Science Charter', conditionDesc: '1+ Research Lab & $100+ Treasury', benefits: '+35% Lab RP Output · +15% Research Speed', tradeoffs: '+10% Building Upkeep', labRpBonus: 0.35, researchSpeedBonus: 0.15, upkeepBonus: 1.10, defBonus: 0, atkBonus: 0, speedBonus: 0, moneyBonus: 0, manpowerBonus: 0 },
  { id: 'bastion_act', name: 'Homeland Bastion Act', conditionDesc: '2+ Fortresses OR Non-Aligned', benefits: '+25% Division Defense · +25% Fort Strength', tradeoffs: '-10% Division Movement Speed', labRpBonus: 0, researchSpeedBonus: 0, upkeepBonus: 1.0, defBonus: 0.25, fortBonus: 0.25, atkBonus: 0, speedBonus: -0.10, moneyBonus: 0, manpowerBonus: 0 },
  { id: 'diplo_corps', name: 'Foreign Trade & Diplomacy', conditionDesc: 'Democracy OR 1+ Active Allies', benefits: '+20% Money Income · +0.8 RP/s Base', tradeoffs: '-10% Division Attack', labRpBonus: 0, baseRpBonus: 0.8, researchSpeedBonus: 0, upkeepBonus: 1.0, defBonus: 0, atkBonus: -0.10, speedBonus: 0, moneyBonus: 0.20, manpowerBonus: 0 },
  { id: 'martial_law', name: 'National Martial Law', conditionDesc: 'At War AND (Fascism, Communism, or 4+ Divs)', benefits: '+15% Division Attack · +30% Manpower Recovery', tradeoffs: '-20% Research Speed · -15% Consumer Goods', labRpBonus: 0, researchSpeedBonus: -0.20, goodsPenalty: 0.85, upkeepBonus: 1.0, defBonus: 0, atkBonus: 0.15, speedBonus: 0, moneyBonus: 0, manpowerBonus: 0.30 },
];

export interface RGBColor {
  r: number;
  g: number;
  b: number;
  hex: string;
  darkHex: string;
  brightHex: string;
}

export interface CountryData {
  id: number;
  isoId: string | number;
  name: string;
  polygons: { outer: [number, number][]; holes: [number, number][][] }[];
  path2d: Path2D | null;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  totalTiles: number;
  ownerTileCounts: Map<number, number>;
  controller: number;
  cities: number;
  maxCities: number;
  baseMaxCities: number;
  factories: number;
  labs: number;
  forts: number;
  ports: number;
  airbases: number;
  silos: number;
  maxFactories: number;
  queuedCities?: number;
  queuedFactories?: number;
  queuedForts?: number;
  queuedPorts?: number;
  queuedAirbases?: number;
  queuedSilos?: number;
  tilesList: number[];
  provinceIds: number[];
}

export interface ProvinceData {
  id: number;
  countryId: number;
  name: string;
  tilesList: number[];
  totalTiles: number;
  ownerTileCounts: Map<number, number>;
  controller: number;
  hubTile: number;
  x: number;
  y: number;
  isCoastal: boolean;
  seaTile: number;
}

export interface NationBonuses {
  atk: number;
  def: number;
  infAtk: number;
  infDef: number;
  armAtk: number;
  armHp: number;
  speed: number;
  factory: number;
  upkeep: number;
  armyUpkeepMult: number;
  encBonus: number;
  reinfRate: number;
  frontlineBonus: number;
  fortPowerMult: number;
  fortSiegeMult: number;
  aaDefenseMult: number;
  slotsPerCity: number;
  bonusMaxCities: number;
  factoryBuildTimeMult: number;
  baseRpRate: number;
  labRpMult: number;
  researchSpeedBonus: number;
  transportSpeedMult: number;
  portSpeedMult: number;
  amphibPenaltyMult: number;
  transportArmorMult: number;
  navalHpMult: number;
  navalAtkMult: number;
  navalSpeedMult: number;
  subAtkMult: number;
  aswDetectMult: number;
  shoreBombardMult: number;
  airSpeedMult: number;
  airAtkMult: number;
  airHpMult: number;
  bomberGroundMult: number;
  aaResistMult: number;
  missileRange: number;
  missileDmgMult: number;
  nukeRadiusMult: number;
  moneyMult: number;
  manpowerMult: number;
  infCostMult: number;
  govMult: number;
  goodsMult: number;
  milMult: number;
  tanksUnlocked: boolean;
  airUnlocked: boolean;
  missilesUnlocked: boolean;
  nukesUnlocked: boolean;
  icbmUnstoppable: boolean;
}

export interface NationState {
  id: number;
  name: string;
  emblem?: string;
  color: RGBColor;
  alive: boolean;
  isAI: boolean;
  autoCapture: boolean;
  playerName?: string | null;
  ideology: string;
  ideologyCooldown: number;
  draftPolicy: string;
  econPolicy: string;
  statePolicy: string;
  draftSurgeCooldown: number;
  econSurgeCooldown: number;
  capitalTile: number;
  capitalX: number;
  capitalY: number;
  money: number;
  manpower: number;
  goods: number;
  infEquip: number;
  tanks: number;
  researchPoints: number;
  missiles: number;
  nukes: number;
  enrichmentProg: number;
  allocGov: number;
  allocGoods: number;
  allocMil: number;
  tankProdShare: number;
  rates: { money: number; manpower: number; goods: number; inf: number; tanks: number; rp: number; armyUpkeep: number };
  lowFunding: boolean;
  unitSerials: Record<string, number>;
  relations: Map<number, number>;
  relCooldowns: Map<number, number>;
  formedId: string | null;
  formedBonuses: Record<string, number> | null;
  unlockedTechs: Set<string>;
  activeTech: string | null;
  techProgress: number;
  completedFocuses: Set<string>;
  activeFocus: string | null;
  focusProgress: number;
  researchSpeedMult?: number;
  labCount?: number;
  totalOwnedTiles: number;
  labelCache: { text: string; cx: number; cy: number; angle: number; fontSize: number; letterSpacing: number; tileCount: number } | null;
  _bonuses: NationBonuses | null;
  _bonusesDirty: boolean;
  aiWarCooldown: number;
  aiBuildCooldown: number;
  aiPlanCooldown: number;
  aiStrikeCooldown: number;
}

export interface Division {
  id: number;
  nationId: number;
  type: UnitType;
  name: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  target: { x: number; y: number } | null;
  frontlineId: number | null;
  frontlineSlot: number;
  encircled: boolean;
  isEmbarked: boolean;
  inSeaTransit: boolean;
  seaDest: { x: number; y: number } | null;
  sortieCd?: number;
}

export interface Frontline {
  id: number;
  nationId: number;
  points: { x: number; y: number }[];
  dirX: number;
  dirY: number;
  divisionIds: number[];
}

export interface Building {
  id: number;
  type: BuildingType;
  tileIdx: number;
  x: number;
  y: number;
  countryId: number;
  built: boolean;
  buildProg: number;
  buildTime: number;
  hp: number;
  maxHp: number;
}

export interface TrainingOrder {
  id: number;
  nationId: number;
  provId: number;
  type: UnitType;
  x: number;
  y: number;
  prog: number;
  total: number;
}

export interface SeaLane {
  aTile: number;
  bTile: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  aCountry: number;
  bCountry: number;
  dist: number;
}

export interface GameState {
  phase: 'LOADING' | 'MAIN_MENU' | 'SELECT_COUNTRY' | 'PLAYING' | 'GAME_OVER';
  countries: CountryData[];
  countryByName: Map<string, number>;
  provinces: ProvinceData[];
  nations: NationState[];
  playerId: number;
  selectedCountryId: number;
  hoveredCountryId: number;
  selectedProvinceId: number;
  hoveredProvinceId: number;
  provinceSpawnSeq: number;
  speed: number;
  simTime: number;
  peaceEraAnnounced: boolean;
  tileCountry: Int16Array;
  tileProvince: Int32Array;
  tileOwner: Int16Array;
  tileSupplied: Uint8Array;
  tileCaptureOwner: Int16Array;
  tileCaptureProg: Float32Array;
  tileCoastal: Uint8Array;
  tileBuildingCount: Uint8Array;
  seaLanes: SeaLane[];
  seaLinks: Map<number, number[]>;
  divisions: Division[];
  nextDivId: number;
  trainingQueue: TrainingOrder[];
  nextTrainId: number;
  selectedDivIds: Set<number>;
  frontlines: Frontline[];
  nextFrontlineId: number;
  frontlineDrawMode: boolean;
  frontlineDraft: { x: number; y: number }[];
  autoCapture: boolean;
  buildings: Building[];
  builtForts: Building[];
  builtPorts: Building[];
  nextBuildingId: number;
  buildMenuOpen: boolean;
  buildMode: BuildingType | null;
  strikeMenuOpen: boolean;
  strikeMode: 'missile' | 'nuke' | null;
  previewFormableId: string | null;
  navalTracers: { ax: number; ay: number; bx: number; by: number; color: string; life: number }[];
  activeMissiles: { nationId: number; kind: 'missile' | 'nuke'; ax: number; ay: number; tx: number; ty: number; progress: number; duration: number; icbmUnstoppable: boolean }[];
  blastFlashes: { x: number; y: number; maxR: number; life: number; maxLife: number; color: string; isNuke: boolean }[];
  nukeZones: { x: number; y: number; radius: number; life: number; maxLife: number; nationId: number }[];
  screenShake: number;
  activeTechSector: string;
  militaryFilter: string;
  pendingDisbandId: number;
  pendingDisbandTimer: number;
  skipMainMenuOnce: boolean;
  settings: { mobileMode: boolean; edgePan: boolean };
  touchMode: 'pan' | 'box' | 'order';
  touchState: { activeCount: number; pinchDist: number; pinchMidX: number; pinchMidY: number; _wasPinching?: boolean };
  wars: Set<string>;
  allies: Set<string>;
  justifications: Map<string, { attackerId: number; targetId: number; remaining: number; total: number }>;
  cam: { x: number; y: number; zoom: number };
  keys: Set<string>;
  pointer: { x: number; y: number; down: boolean; button: number; dragStartX: number; dragStartY: number; panStartCamX: number; panStartCamY: number; isPanning: boolean; isBoxSelect: boolean; movedDist: number };
  tilesDirty: boolean;
  buildingsDirty: boolean;
  supplyDirty: boolean;
  lastTileRenderTime: number;
  supplyTimer: number;
  econTimer: number;
  aiTimer: number;
  aiCursor: number;
  hudTimer: number;
  autoBorderCacheTime: number;
  autoBorderCache: number[];
  autoBorderCacheByNation?: Map<number, { time: number; tiles: number[] }>;
  labelDirtySet: Set<number>;
  events: { text: string; id: number }[];
  stats: { warsWon: number; annexed: number; peakDivs: number };
  _loopStarted?: boolean;
  isHeadless?: boolean;
  onNotify?: (nationId: number, text: string, sound?: string) => void;
  onGameOverForNation?: (nationId: number, won: boolean, message: string) => void;
  onSyncTile?: (tileIdx: number, newOwnerId: number) => void;
}
