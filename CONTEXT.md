# threejs-worldgen

Procedural worlds you can walk through or orbit: terrain, biomes, vegetation, water and settlements, rendered with
three.js. This glossary fixes the words; it says nothing about how they are built.

## Language

### Forest and cover

**Forest**:
Land where tree crowns cover at least 40% of the ground across at least half a hectare. A local measure.
_Avoid_: woods, jungle

**Woodland**:
Land with scattered trees whose crowns cover 10–40% of the ground, such as savanna, wood pasture or pinyon–juniper.
_Avoid_: open forest, sparse forest

**Stand**:
One continuous patch of forest with a single character (species mix, age, density), from 0.5 ha to about 200 ha.
_Avoid_: grove, clump, cluster, patch

**Canopy**:
The layer formed by the crowns of a stand's tallest trees.
_Avoid_: crown layer, foliage

**Understory**:
The plants beneath the canopy: shrubs, young trees, ferns and herbs.
_Avoid_: undergrowth

**Canopy cover**:
The share of the ground under tree crowns, seen from straight above, averaged over an area.
_Avoid_: forest density, tree density (those mean trees per hectare)

**Cover target**:
The canopy cover a biome averages over a few kilometres, for example 85% for temperate deciduous forest.

**Cover field**:
The seeded, terrain-following map of canopy cover over the whole world; it averages to each biome's cover target.
_Avoid_: forest mask, density map

### Openings and boundaries

**Clearing**:
An open gap inside a forest, from one fallen tree up to a few hectares, holding grass, herbs or shrubs.
_Avoid_: glade, gap

**Edge**:
The zone where a stand meets open land, a clearing or a corridor. Natural edges are irregular and graded; edges made by
people are straight and abrupt.
_Avoid_: border, margin, fringe

**Ecotone**:
A band 50–200 m wide where one forest type or biome blends into the next.
_Avoid_: transition zone

**Corridor**:
A strip cleared through forest along a road, power line or other route.
_Avoid_: cutline, right-of-way

### Altitude and water

**Treeline**:
The altitude above which trees stop growing, set by the biome's temperature.
_Avoid_: timberline

**Krummholz**:
Stunted, wind-shaped trees in the last band below the treeline.
_Avoid_: dwarf trees

**Creek**:
A natural stream smaller than a river; the smallest channel the world shows.
_Avoid_: stream, brook

**Riparian strip**:
A belt of trees and shrubs, 20–80 m wide, that follows a creek or river, even through open land.
_Avoid_: gallery forest, riverine strip
