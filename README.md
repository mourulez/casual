# Casual

Juego 3D de una sola pantalla para móvil. Un robot de cuatro patas anda y vuela sobre un planeta.

El nivel 1 es un planeta con una tierra grande y un océano que se cruza en plataformas flotantes o volando, que gasta mucha más batería. Los caminos de tierra llevan hasta donde atraca cada una. Los otros 24 son aún un lienzo limpio: la misma esfera con tres estrellas y una bandera a cuadros.

- **Desliza el dedo** y el robot anda hacia ese lado; el planeta gira bajo él para que no se mueva del sitio. Es un pad invisible: donde apoyas es el centro, cuanto más te apartas más corre, y sigue hasta que sueltas. Andando va más deprisa que volando (`PAD_SPEED` en `src/controls.ts`).
- **Deja pulsado** sin mover y salen micromotores de las pezuñas: el robot sube hasta un tope, contado desde donde despegó, y se queda ahí hasta que sueltes o se agote la batería; cuando queda poca, la llama se va apagando. Con el mismo dedo lo diriges mientras tanto. Si sueltas y vuelves a pulsar enseguida, despega en carrera. Volver a dejar pulsado en el aire da otro empujón.
- **Toca dos veces** y hace el molinillo: coge impulso, flota y da una vuelta entera con las patas abiertas por la fuerza centrífuga, y cae de pie. Se puede dirigir mientras gira y, si dejas pulsado el segundo toque, encadena con el despegue. Solo sale desde el suelo.
- **La batería** va de 0 a 100 y es una sola carga para todo el nivel. Desde que se desenchufa baja sola, 0,72 por segundo; andando a tope baja 1,2, con los motores 16, y cada salto o molinillo cuesta 2 más. Son los mismos valores en todos los niveles (`COST` en `src/game.ts`). Es lo único que limita el vuelo: da para unos 6 segundos seguidos. Se ve encima del robot. Si se agota, se pierde, con una recarga de emergencia por intento; en el aire, antes cae: sobre el agua se electrocuta, y junto a la bandera gana.
- **Los cactus robot** duermen, se despiertan, sacan las patas, andan hasta otro sitio y se vuelven a parar. Son de metal liso, en su maceta. Tocarlos, también si duermen, quita 12 de batería: el robot cae de espaldas, tarda un momento en levantarse y después es invulnerable un rato. El molinillo destruye los que estén cerca, y cada uno suelta tres rayos de energía que devuelven 3 cada uno (`STING` y `BOLT` en `src/game.ts`). Por ahora hay tres en el nivel 1; se colocan con `cacti` en `src/level.ts`.
- **El panel solar** es el inicio de cada nivel: el robot está enchufado a él por la espalda y se suelta solo en cuanto hace algo. El panel no se puede atravesar.
- **Las estrellas** se cogen al tocarlas, andando o volando. Son opcionales. Arriba a la izquierda hay tres huecas que se van llenando.
- **El agua electrocuta** en cuanto el robot la toca. Las plataformas van y vienen, esperan un momento en cada punta y llevan al robot que tengan encima, también si salta en el sitio.
- **Ganas** al pisar junto a la bandera. Se pierde en el agua o sin batería. La otra derrota (quemado), con su animación y su caja, está lista pero ninguna regla la activa: `game.lose('dead')`; en `npm run dev` se ve desde la consola con `casual.game.lose('dead')`.
- **La sombra** del robot cae siempre recta: marca dónde va a caer.

El control también sabe andar por paredes y techos, saltar desde una pared, agarrarse a ella volando y soltarse del techo. En una esfera no hace falta; está listo para niveles que tengan algo encima (`core` y `path` en `src/level.ts`) y lo comprueba `tests/walls.test.ts`.

## Niveles y estrellas

El listado se abre desde la pausa y desde el final. Son 25 niveles. Cada cinco cambia el color, que es también el del fondo al jugarlos (`colorOf` en `src/progress.ts`).

- Un nivel se abre al superar el anterior. Se puede repetir cuanto se quiera y cuenta el mejor resultado.
- «Siguiente nivel» sale siempre que el siguiente esté abierto, también en pausa.
- Cada cinco niveles hay una puerta que además pide un mínimo de estrellas: 6, 14, 23 y 33 (`gateOf` en `src/progress.ts`).
- El botón del vídeo suma una estrella al total. Aún no hay anuncio (`watchVideo` en `src/main.ts`), así que de momento es gratis.
- El progreso se guarda en el navegador (`localStorage`), por número de nivel.

Direcciones útiles:

- `#2` abre ese nivel, aunque esté bloqueado en el listado.
- `#debug` abre el listado con todos los niveles desbloqueados. Es lo único que cambia: el progreso se guarda como siempre. `#debug/12` abre uno directamente.
- `#reset` borra el progreso guardado en ese navegador y empieza por el nivel 1.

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

- `src/level.ts`: los niveles (forma, inicio, bandera y estrellas).
- `src/relief.ts`: un planeta con tierra, agua e islas: dónde está la orilla, las lomas y la hierba.
- `src/raft.ts`: las plataformas que flotan.
- `src/land.ts` y `src/sea.ts`: cómo se dibujan la tierra, la playa y el agua.
- `src/cactus.ts` y `src/garden.ts`: los cactus robot, con su ritmo, y cómo se dibujan ellos y la energía que sueltan.
- `src/hurt.ts`: los tiempos y la caída al tocar un cactus.
- `src/fish.ts`: los peces, que son solo un adorno.
- `src/trunk.ts` y `src/palm.ts`: la palmera, el tronco por el que se sube y su dibujo.
- `src/texture.ts`: las texturas de la hierba y de la tierra, que se dibujan al cargar.
- `src/surface.ts` y `src/mesh.ts`: qué es una forma, la esfera y cómo se saca la malla de cualquier forma.
- `src/controls.ts`: el pad invisible.
- `src/game.ts` y `src/flight.ts`: las reglas, la batería y el movimiento del robot, sin dibujo; el vuelo.
- `src/spin.ts`: los tiempos, la altura y el giro del molinillo.
- `src/robot.ts`: el robot, con pasos e IK calculados por código.
- `src/screen.ts`: la pantalla led de su cara.
- `src/robot-mesh.ts`: sus piezas ya modeladas. Las genera `npm run robot` (`tools/robot.ts`); solo hace falta tras cambiar su forma.
- `src/jet.ts`: los micromotores y el humo.
- `src/charger.ts`: el panel solar, con su cable y su enchufe simulados.
- `src/shade.ts` y `src/ghost.ts`: la sombra del robot y su contorno cuando algo lo tapa.
- `src/star.ts` y `src/flag.ts`: las estrellas y la bandera, con su palo flexible.
- `src/world.ts` y `src/main.ts`: la escena, la cámara y la interfaz.
- `src/progress.ts` y `src/menu.ts`: el progreso, las reglas que abren los niveles y el listado.
- `src/confetti.ts` y `src/portrait.ts`: el confeti y el retrato vivo del robot en la pausa y en las derrotas.
