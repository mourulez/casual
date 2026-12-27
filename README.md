# Casual

Juego 3D de una sola pantalla para móvil. Un robot de cuatro patas camina por todas las caras de una forma.

- **Arrastra** para girar la forma y **toca** un punto para que el robot camine hasta él.
- **Ganas** al llegar a la estrella. Las tres luces escondidas son opcionales y dan las tres estrellas del nivel, pero el juego no lo cuenta.
- **Pierdes** si se agota la batería, que solo se gasta al caminar. Lo que la batería no alcanza se marca en rojo.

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

- `src/level.ts`: los niveles (forma, inicio, meta, luces y batería).
- `src/surface.ts`, `src/mesh.ts` y `src/path.ts`: las formas, su malla y el camino más corto sobre ellas.
- `src/game.ts`: las reglas, sin dibujo.
- `src/robot.ts`: el robot, con pasos e IK calculados por código.
- `src/world.ts`, `src/controls.ts` y `src/main.ts`: escena, gestos e interfaz.
