# Casual

Juego 3D de una sola pantalla para móvil. Un robot de cuatro patas camina por todas las caras de una forma.

- **Arrastra** para girar la forma y **toca** un punto para que el robot camine hasta él.
- **Ganas** al llegar a la estrella; basta con pasar cerca, igual que con las luces. Las tres luces escondidas son opcionales y dan las tres estrellas del nivel, pero el juego no lo cuenta.
- **Pierdes** si se agota la batería, que se gasta al caminar y, poquísimo, cuando el robot gira en el sitio para mirarte. Lo que la batería no alcanza se marca en rojo. Una vez por intento, la recarga de emergencia deja seguir con un 20 %; está pensada para ir tras un anuncio en vídeo, que aún no existe (`watchVideo` en `src/main.ts`).
- **Mueres** si tocas una zona de franjas rojas. El camino más corto no las esquiva: si las cruza, se marca en rojo y da tiempo a cambiar de rumbo.

## Desarrollo

Requiere Node 22.18 o posterior.

```sh
npm install
npm run dev      # servidor local, accesible desde el móvil en la misma red
npm test
npm run build
```

Cada subida a `main` se publica en GitHub Pages con `.github/workflows/deploy.yml`.

## Código

Para abrir un nivel concreto, añade su número a la dirección: `#2`.

- `src/level.ts`: los niveles (forma, inicio, meta, luces, batería y, si las hay, zonas de muerte).
- `src/surface.ts`, `src/mesh.ts` y `src/path.ts`: las formas, su malla y el camino más corto sobre ellas.
- `src/game.ts`: las reglas, sin dibujo.
- `src/robot.ts`: el robot, con pasos e IK calculados por código.
- `src/world.ts`, `src/controls.ts` y `src/main.ts`: escena, gestos e interfaz.
- `src/confetti.ts` y `src/portrait.ts`: el confeti y el retrato del robot derrotado de la caja central.
