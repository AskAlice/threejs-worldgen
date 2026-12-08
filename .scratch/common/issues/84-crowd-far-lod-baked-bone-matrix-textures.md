# 84: Crowd far LOD from baked bone-matrix textures

**Status:** needs-triage

**Blocked by:** None (can start immediately).

`threejs-crowd` (common 18) has two LOD tiers: an active ragdoll or full-rate animation near the focus, and
reduced-rate animation (`farHz`, ticks staggered over frames) beyond `lodDistance`. Every agent still poses its 15
ragdoll bodies on the CPU (clip sampling is most of the crowd's cost) and writes 15 instance matrices a frame. That
holds 120 agents at 50–58 fps, but not thousands. The far tier CHARACTERS.md asks for is GPU animation: clips baked
once into a bone-matrix texture and played in the vertex shader, with no CPU pose.

- [ ] Bake each `threejs-character` clip (and the locomotion blend-tree speeds) into a texture of per-frame body
      matrices, from the same `CLIPS` the CPU samples
- [ ] Far agents draw from the texture (one draw per body part or one skinned instanced mesh), with clip, phase,
      heading and position per instance; no `Character.update` while far
- [ ] Hand-off far ↔ mid keeps the phase, so there is no pop at `lodDistance`
- [ ] A 1000-agent demo setting runs at ≥30 fps on WebGPU and WebGL

## Comments
