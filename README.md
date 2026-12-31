# Casual

Juego 3D de una sola pantalla para móvil. Un robot de cuatro patas camina por todas las caras de una forma.

- **Arrastra** para girar la forma y **toca** un punto para que el robot camine hasta él.
- **Ganas** al tocar la bandera; basta con pasar cerca, igual que con las estrellas. Las tres estrellas escondidas son opcionales, y durante la partida el juego no dice cuántas faltan.
- **Pierdes** si se agota la batería, que se gasta al caminar y, poquísimo, cuando el robot gira en el sitio para mirarte. La batería es la misma en todos los niveles (`BATTERY` en `src/game.ts`): la dificultad se ajusta con la forma, las estrellas, la bandera y la salida, nunca con la pila. El camino no avisa si no va a alcanzar. Una vez por intento, la recarga de emergencia deja seguir con un 20 %; está pensada para ir tras un anuncio en vídeo, que aún no existe (`watchVideo` en `src/main.ts`).
- **Mueres** si tocas la lava, una gelatina espesa que cubre las zonas de muerte o llena un hueco entero, como la pulpa de la sandía del nivel 4. El camino más corto no la esquiva: si la cruza, la lava se enciende, el camino avisa con otro color y da tiempo a cambiar de rumbo.
- **Te electrocutas** si te toca un rayo encendido. Salta entre dos terminales a ritmo fijo: 1,6 segundos encendido y 2,4 apagado; justo antes de saltar, los terminales chisporrotean. En algunos niveles luce por mitades que se turnan, 2,4 segundos cada una. Si hay una estrella en la línea del rayo, no basta con pasar cerca: hay que entrar a cogerla y salir a tiempo. Hay que esperar cerca y cruzar cuando se apaga. El camino no avisa en rojo, porque depende del momento.
- **Te sumerges** en el agua, que es como gelatina: tiene sus propios límites, no se derrama y no cambia por dónde se pisa. Dentro, el robot avanza a la mitad de velocidad y cada paso gasta el doble de batería.
- **La cinta verde** lleva al robot hacia donde van sus olas: si está parado, viaja sin gastar batería; si camina, su velocidad se suma a favor y se resta en contra, así que cada tramo gasta menos o más. De lado no hace nada. Si cubre media forma como un glaseado, gira de una pieza: más despacio cuanto más cerca del centro. El camino más corto no la tiene en cuenta.
- **Te subes** a una plataforma tocándola. Espera un momento en cada parada; si el robot llega tarde, se queda en el borde y hay que volver a tocarla. Mientras te lleva no gasta batería. Si el robot camina por donde va a parar, uno espera al otro. Para bajar, toca un punto de la forma: el robot sale en la siguiente parada.

## Prueba de vuelo

Hay cinco niveles de prueba que no están en el listado ni cuentan para el progreso: `#planetoide`, un planeta redondo con una C y una caja abierta por un lado, hechas de piezas sueltas (`pieces`), en el que la vista rodea lo justo para que nada tape al robot (`flight.grip.nooks` y `follow` en `src/main.ts`); `#techo`, una C por la que el robot sube andando hasta quedar boca abajo (`flight.grip`: los pies se agarran a todo, la forma no gira con él; dejando pulsado se suelta del techo o salta desde la pared, y volando se agarra a las paredes, con holgura en la inclinación: `WALL` en `src/game.ts`); `#cubo`, con escalones de todo tipo y dos plataformas a las que hay que volar (a la alta, solo desde la baja); `#esfera`, el mismo recorrido sobre un planeta redondo, y `#vuelo`, un planeta partido por un mar de lava. Se definen en `trials` (`src/level.ts`).

- **Desliza el dedo** y el robot camina hacia ese lado; el planeta gira bajo él para que no se mueva del sitio. Es un pad invisible: donde apoyas es el centro, cuanto más te apartas más corre, y sigue hasta que sueltas. Aquí no se toca para caminar.
- **Deja pulsado** y salen micromotores de las pezuñas: el robot sube hasta un tope, contado desde donde despegó, y se queda ahí hasta que sueltes o se agote la batería. Con el mismo dedo lo diriges mientras tanto. Si sueltas y vuelves a pulsar enseguida, despega en carrera.
- En el aire, el pad lo mueve igual y a la misma velocidad. Su sombra cae siempre recta: marca dónde va a caer.
- Volver a dejar pulsado en el aire da otro empujón. La batería es el combustible: vuelve a llenarse al pisar suelo.

## Niveles y estrellas

El listado se abre desde la pausa y desde cualquier final. Son 50 niveles. Cada cinco niveles cambia el color, que es también el del fondo al jugarlos (`colorOf` en `src/progress.ts`).

- «Ver niveles» está en todas las cajas. «Siguiente nivel» sale siempre que el siguiente esté abierto, también en pausa o al perder repitiendo un nivel ya superado.
- Un nivel se abre al superar el anterior. Se puede repetir cuanto se quiera y cuenta el mejor resultado.
- Cada cinco niveles hay una puerta que además pide un mínimo de estrellas: 6, 14, 23, 33, 44, 56, 69, 83 y 98 (`gateOf` en `src/progress.ts`).
- El botón del vídeo suma una estrella al total. Aún no hay anuncio, así que de momento es gratis.
- El progreso se guarda en el navegador (`localStorage`).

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

Para abrir un nivel concreto, añade su número a la dirección: `#2`. Funciona aunque esté bloqueado en el listado.

Con `#debug` se abre el listado con todos los niveles desbloqueados. Es lo único que cambia: la batería se gasta y el progreso se guarda como siempre. `#debug/12` abre uno directamente.

Con `#reset` se borra el progreso guardado en ese navegador y se empieza por el nivel 1. Sirve para probar de cero tras cambiar el orden de los niveles: lo guardado va por número de nivel y no se convierte.

- `src/level.ts`: los niveles (forma, inicio, meta, estrellas y, si las hay, zonas de muerte, plataforma, agua, rayo y cinta).
- `src/figures-11-25.ts` y `src/figures-26-50.ts`: los niveles 11 a 50, cada uno con su figura y todavía sin mecánicas. `src/figure.ts` los monta.
- `src/sculpt.ts`: formas libres, hechas de piezas sencillas (bolas, tubos, huecos…) que se funden entre sí.
- `src/progress.ts` y `src/menu.ts`: el progreso, las reglas que abren los niveles y el listado.
- `src/platform.ts`: la plataforma deslizante, su recorrido y sus esperas.
- `src/beam.ts` y `src/bolt.ts`: el rayo, su ritmo y su dibujo. Sirve cualquier recorrido entre dos terminales, que el robot rodea al caminar.
- `src/belt.ts`: la cinta transportadora, una capa de gelatina que fluye sobre la forma; dice dónde está, hacia dónde va y cómo se dibuja.
- `src/water.ts`: el agua. Vale cualquier forma cerrada de `src/surface.ts`; refracta una copia de lo ya dibujado, sin dibujar la escena dos veces.
- `src/beach-ball.ts`: la pelota de playa que flota en el agua (`ball` en el nivel). Es un adorno: reacciona al robot, al dedo y a los giros, pero las reglas no la conocen.
- `src/lava.ts`: la lava de las zonas de muerte. Cubre lo que marque `hazard` en cualquier forma, sin salirse nunca de ese límite.
- `src/magma.ts`: la lava maciza (`magma` en el nivel). Vale cualquier forma cerrada, igual que el agua; se ve hacia dentro sin copiar ni repetir la escena.
- `src/rind.ts`: los colores de corteza de sandía del nivel 4.
- `src/surface.ts`, `src/mesh.ts` y `src/path.ts`: las formas, su malla y el camino más corto sobre ellas.
- `src/game.ts`: las reglas, sin dibujo.
- `src/flight.ts`, `src/jet.ts` y `src/shade.ts`: las reglas del vuelo (`flight` en el nivel), los micromotores y el humo, y las sombras, que donde se vuela caen siempre rectas hacia el suelo.
- `src/robot.ts`: el robot, con pasos e IK calculados por código.
- `src/screen.ts`: la pantalla led de su cara y todo lo que se dibuja en ella.
- `src/robot-mesh.ts`: sus piezas ya modeladas. Las genera `npm run robot` (`tools/robot.ts`); solo hace falta tras cambiar su forma.
- `src/star.ts` y `src/flag.ts`: las estrellas y la bandera de la meta, con su palo flexible.
- `src/world.ts`, `src/controls.ts` y `src/main.ts`: escena, gestos e interfaz.
- `src/confetti.ts` y `src/portrait.ts`: el confeti y los retratos vivos del robot en la caja central.
