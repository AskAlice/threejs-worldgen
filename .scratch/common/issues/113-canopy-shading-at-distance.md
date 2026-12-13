# 113: Canopy shading at distance (T4)

**Status:** ready-for-agent
**Blocked by:** [112 — Cover field v1](112-cover-field-v1.md)

Parent: [common 109](109-spec-forests-from-ground-to-orbit.md). Build a camera-centred cover texture from the lattice and shade it in the terrain material: canopy colour, roughness and self-shadow where cover is high. Distant hills look forested to the horizon, past the last impostor.

## Acceptance

- [ ] The cover texture follows the camera and updates incrementally, within the upload budget
- [ ] Terrain far away shows canopy where cover is high and ground where it isn't
- [ ] No visible seam where tree instances end and canopy shading takes over (shot)
- [ ] Works on WebGPU and WebGL2
- [ ] Gate 110 passes
