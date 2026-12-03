Reuse buffers across spatial queries

Refs #3020

### Changed

- Scene radius and arc queries reuse their nearby-candidate storage without clearing and regrowing it on each query.

### Fixed

- Nested radius and arc queries during candidate filtering keep their results separate and preserve traversal order.
