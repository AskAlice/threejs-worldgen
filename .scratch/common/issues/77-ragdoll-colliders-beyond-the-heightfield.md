# 77: Ragdoll colliders beyond the heightfield (props, trees, other ragdolls)

**Status:** needs-triage

**Blocked by:** None (can start immediately). Wanted by common 17 (impact triggers) and 18 (crowds).

`threejs-ragdoll` (common 16) collides with the ground height function and with itself only. A ragdoll falls through
props, tree trunks, buildings, vehicles and other ragdolls. CHARACTERS.md asks for a Jolt adapter (Rapier fallback);
common 16 shipped its own small deterministic XPBD solver instead (no new dependency), so this ticket decides how the
rest of the world collides with it.

- [ ] Decide: simple static colliders in the own solver (capsules, boxes, spheres; tree trunks and props as proxies)
      plus ragdoll-against-ragdoll capsule pairs, or a Jolt/Rapier adapter behind the same `RagdollSim` API
- [ ] A ragdoll dropped onto a prop or against a trunk stops on it and settles; two ragdolls pile up instead of
      passing through each other
- [ ] Contact reports (body, point, normal, impulse) per step, so a character can trigger on hits (common 17)
- [ ] Determinism and the stability tests still hold

## Comments
- **2026-12-08** — `threejs-character` (common 17) is waiting on these reports. Its triggers read `TriggerContext.hits`,
  a list of `{ body, impulse, speed, tag }` for the current step, which `Character.hit()` fills today. The solver
  should drain one event per new or strengthened contact each step:
  - `body`: the ragdoll body name
  - `tag`: the tag of the other collider
  - impulse, as a vector and a magnitude
  - relative normal speed
  - contact point

  The `impact` and `contact` conditions then work unchanged. Partial ragdoll also needs a per-body kinematic mode;
  that is tracked in common 81.

