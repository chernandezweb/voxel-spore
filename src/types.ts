// VOXEL-SPORE // Core Types, Block Definitions & Crafting Recipes

export const enum BlockId {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  SAND = 4,
  WATER = 5,
  WOOD = 6,
  LEAVES = 7,
  PLANKS = 8,
  COBBLE = 9,
  COAL_ORE = 10,
  CRYSTAL_ORE = 11,
  GOLD_ORE = 12,
  TORCH = 13,
  SPORE_GRASS = 14,
  CYBER_WALL = 15,
  GLASS = 16,
  TNT = 17,
  BEDROCK = 18,
}

export interface BlockDef {
  id: BlockId;
  name: string;
  hardness: number; // seconds to mine (0 = instant, Infinity = unbreakable)
  drop: BlockId;
  solid: boolean;
  emissive?: boolean;
  lightRadius?: number; // in tiles
  lightColor?: string;
  transparent?: boolean;
  topColor: string;
  sideColor: string;
  accentColor?: string;
  sound: 'dirt' | 'stone' | 'wood' | 'crystal' | 'sand';
  minimapColor: string;
}

export const BLOCK_DEFS: Record<BlockId, BlockDef> = {
  [BlockId.AIR]: {
    id: BlockId.AIR, name: 'Air', hardness: 0, drop: BlockId.AIR,
    solid: false, transparent: true, topColor: '#000000', sideColor: '#000000',
    sound: 'dirt', minimapColor: '#090d17',
  },
  [BlockId.GRASS]: {
    id: BlockId.GRASS, name: 'Grass', hardness: 0.35, drop: BlockId.DIRT,
    solid: true, topColor: '#3ec46d', sideColor: '#7a5236', accentColor: '#2ea057',
    sound: 'dirt', minimapColor: '#3ec46d',
  },
  [BlockId.DIRT]: {
    id: BlockId.DIRT, name: 'Dirt', hardness: 0.32, drop: BlockId.DIRT,
    solid: true, topColor: '#8c5e3c', sideColor: '#6b452a', accentColor: '#a8744e',
    sound: 'dirt', minimapColor: '#8c5e3c',
  },
  [BlockId.STONE]: {
    id: BlockId.STONE, name: 'Stone', hardness: 0.65, drop: BlockId.COBBLE,
    solid: true, topColor: '#707e94', sideColor: '#4c576b', accentColor: '#91a0b8',
    sound: 'stone', minimapColor: '#707e94',
  },
  [BlockId.SAND]: {
    id: BlockId.SAND, name: 'Sand', hardness: 0.28, drop: BlockId.SAND,
    solid: true, topColor: '#e8d084', sideColor: '#c4ab5e', accentColor: '#f7e4a3',
    sound: 'sand', minimapColor: '#e8d084',
  },
  [BlockId.WATER]: {
    id: BlockId.WATER, name: 'Water', hardness: Infinity, drop: BlockId.AIR,
    solid: false, transparent: true, topColor: '#1b8cc4', sideColor: '#12618f', accentColor: '#56d1ff',
    sound: 'sand', minimapColor: '#1b8cc4',
  },
  [BlockId.WOOD]: {
    id: BlockId.WOOD, name: 'Oak Log', hardness: 0.50, drop: BlockId.WOOD,
    solid: true, topColor: '#a88352', sideColor: '#694628', accentColor: '#4a2f19',
    sound: 'wood', minimapColor: '#7d5532',
  },
  [BlockId.LEAVES]: {
    id: BlockId.LEAVES, name: 'Leaves', hardness: 0.20, drop: BlockId.LEAVES,
    solid: true, topColor: '#299c52', sideColor: '#1b733b', accentColor: '#52d47b',
    sound: 'dirt', minimapColor: '#248746',
  },
  [BlockId.PLANKS]: {
    id: BlockId.PLANKS, name: 'Wood Planks', hardness: 0.42, drop: BlockId.PLANKS,
    solid: true, topColor: '#c9975b', sideColor: '#9e703c', accentColor: '#deb076',
    sound: 'wood', minimapColor: '#c9975b',
  },
  [BlockId.COBBLE]: {
    id: BlockId.COBBLE, name: 'Cobblestone', hardness: 0.55, drop: BlockId.COBBLE,
    solid: true, topColor: '#647085', sideColor: '#444e61', accentColor: '#8996ad',
    sound: 'stone', minimapColor: '#647085',
  },
  [BlockId.COAL_ORE]: {
    id: BlockId.COAL_ORE, name: 'Coal Ore', hardness: 0.72, drop: BlockId.COAL_ORE,
    solid: true, topColor: '#657285', sideColor: '#485263', accentColor: '#1a1f29',
    sound: 'stone', minimapColor: '#3a4252',
  },
  [BlockId.CRYSTAL_ORE]: {
    id: BlockId.CRYSTAL_ORE, name: 'Spore Crystal', hardness: 0.80, drop: BlockId.CRYSTAL_ORE,
    solid: true, emissive: true, lightRadius: 4.5, lightColor: '#38e8ff',
    topColor: '#29486b', sideColor: '#19304d', accentColor: '#38e8ff',
    sound: 'crystal', minimapColor: '#38e8ff',
  },
  [BlockId.GOLD_ORE]: {
    id: BlockId.GOLD_ORE, name: 'Gold Ore', hardness: 0.78, drop: BlockId.GOLD_ORE,
    solid: true, topColor: '#6e7b8f', sideColor: '#4d586b', accentColor: '#ffe066',
    sound: 'stone', minimapColor: '#ffe066',
  },
  [BlockId.TORCH]: {
    id: BlockId.TORCH, name: 'Cyber Torch', hardness: 0.15, drop: BlockId.TORCH,
    solid: false, emissive: true, transparent: true, lightRadius: 7.5, lightColor: '#ffe066',
    topColor: '#ffe066', sideColor: '#8a5a32', accentColor: '#ff9e2c',
    sound: 'wood', minimapColor: '#ffe066',
  },
  [BlockId.SPORE_GRASS]: {
    id: BlockId.SPORE_GRASS, name: 'Spore Turf', hardness: 0.38, drop: BlockId.SPORE_GRASS,
    solid: true, emissive: true, lightRadius: 2.2, lightColor: '#b666ff',
    topColor: '#6238a8', sideColor: '#352259', accentColor: '#38e8ff',
    sound: 'crystal', minimapColor: '#884ce0',
  },
  [BlockId.CYBER_WALL]: {
    id: BlockId.CYBER_WALL, name: 'Bunker Wall', hardness: 0.70, drop: BlockId.CYBER_WALL,
    solid: true, emissive: true, lightRadius: 2.5, lightColor: '#38e8ff',
    topColor: '#243352', sideColor: '#141d30', accentColor: '#38e8ff',
    sound: 'stone', minimapColor: '#2e456e',
  },
  [BlockId.GLASS]: {
    id: BlockId.GLASS, name: 'Holo Glass', hardness: 0.25, drop: BlockId.GLASS,
    solid: true, transparent: true, topColor: '#9ceeff', sideColor: '#4aa8c7', accentColor: '#ffffff',
    sound: 'crystal', minimapColor: '#9ceeff',
  },
  [BlockId.TNT]: {
    id: BlockId.TNT, name: 'Spore TNT', hardness: 0.25, drop: BlockId.TNT,
    solid: true, topColor: '#ff4455', sideColor: '#cc2233', accentColor: '#ffe066',
    sound: 'wood', minimapColor: '#ff4455',
  },
  [BlockId.BEDROCK]: {
    id: BlockId.BEDROCK, name: 'Bedrock', hardness: Infinity, drop: BlockId.AIR,
    solid: true, topColor: '#1d2433', sideColor: '#111621', accentColor: '#2d374d',
    sound: 'stone', minimapColor: '#1d2433',
  },
};

export interface CraftRecipe {
  id: string;
  result: BlockId;
  count: number;
  ingredients: { block: BlockId; count: number }[];
  desc: string;
}

export const CRAFT_RECIPES: CraftRecipe[] = [
  {
    id: 'planks',
    result: BlockId.PLANKS,
    count: 4,
    ingredients: [{ block: BlockId.WOOD, count: 1 }],
    desc: 'Sturdy building planks',
  },
  {
    id: 'torch',
    result: BlockId.TORCH,
    count: 4,
    ingredients: [
      { block: BlockId.PLANKS, count: 1 },
      { block: BlockId.COAL_ORE, count: 1 },
    ],
    desc: 'Bright bioluminescent night light',
  },
  {
    id: 'torch_crystal',
    result: BlockId.TORCH,
    count: 6,
    ingredients: [
      { block: BlockId.WOOD, count: 1 },
      { block: BlockId.CRYSTAL_ORE, count: 1 },
    ],
    desc: 'Crystal-powered lantern',
  },
  {
    id: 'cyber_wall',
    result: BlockId.CYBER_WALL,
    count: 4,
    ingredients: [
      { block: BlockId.COBBLE, count: 2 },
      { block: BlockId.CRYSTAL_ORE, count: 1 },
    ],
    desc: 'Cyber-Spore 207 neon bunker block',
  },
  {
    id: 'glass',
    result: BlockId.GLASS,
    count: 4,
    ingredients: [{ block: BlockId.SAND, count: 2 }],
    desc: 'Crisp pixel holo-glass',
  },
  {
    id: 'tnt',
    result: BlockId.TNT,
    count: 2,
    ingredients: [
      { block: BlockId.COAL_ORE, count: 2 },
      { block: BlockId.SAND, count: 1 },
    ],
    desc: 'Mine to detonate & blast craters!',
  },
];

export interface InvSlot {
  block: BlockId;
  count: number;
}

export interface PlayerState {
  x: number; // world X
  y: number; // world Y (feet elevation)
  z: number; // world Z
  vx: number;
  vy: number;
  vz: number;
  yaw: number;   // horizontal look angle (radians)
  pitch: number; // vertical look angle (radians, -1.45..1.45)
  onGround: boolean;
  inWater: boolean;
  flying: boolean;
  hp: number;
  maxHp: number;
  invuln: number;
  walkPhase: number;
  swingPhase: number;
  selectedSlot: number;
  hotbar: (InvSlot | null)[];
  backpack: (InvSlot | null)[];
  creative: boolean;
}

export interface MobEntity {
  id: number;
  kind: 'slime' | 'sporeling' | 'golem';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facing: number;
  hp: number;
  maxHp: number;
  hitFlash: number;
  aiTimer: number;
  hopPhase: number;
  hostile: boolean;
}

export interface DroppedItem {
  id: number;
  block: BlockId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

export interface FloatingText {
  x: number;
  y: number;
  z: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface MiningState {
  tx: number;
  ty: number;
  tz: number;
  progress: number; // 0..1
  active: boolean;
}
