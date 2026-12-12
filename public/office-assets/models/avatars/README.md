# Orbital avatar

Orbital is an original Hermes3D model distributed under the repository's MIT
license. Its geometry and colors are defined in
`scripts/generate-orbital-avatar.mjs`. Run that file with Node.js to regenerate
`orbital.glb` using the project's Three.js dependency. The asset includes no
third-party models, textures or external asset references.

The avatar editor offers Orbital as an optional 3D model. Classic remains the
default and supplies the appearance in portraits and when the model cannot
load. Both models use the same color palette. The office uses the GLB's named
limbs with the existing movement and held-object animation.

## Integration references

- [Female presets and stable seed styles](https://github.com/iamlukethedev/Hermes3D/commit/d477e5eab28214615704a33dd76c8d1ca0fa5a40)
- [GLB preview in the editor](https://github.com/EuphoriaLux/Hermes3D/commit/4a30d96204d8e341759214e860943cedcaa4a71f)
- [Bundled avatar model approach](https://github.com/satset19/Hermes3D/commit/64f443f1909bb3be985899be3eb1f43e4365fbed)
- [Per-instance material cloning and disposal](https://github.com/satset19/Hermes3D/commit/01976459ec60ba1f8948928d830be89833a648d3)
