/*  =================================================================
    --------------------- JS: DO ZERO AO JOGO! ----------------------
    =================================================================
*/

// Vicente Ramalho Rita por favorzinho pode ver oque esta errado e corrigir pls
// Vicente Ramanho por favorzinho pode ver os comentarios e corrigir pls :)

Game.createGame();
Game.createBackground("stars");




//  ==================================================  CREATE THINGS
//  DECLARE VARIABLES  ----------------------------------------------
let player;
let coins = newList();
let enemy;
let tung
let BigCoin;

//  START FUNCTION  -------------------------------------------------
let start = function () {

  // cria o player
  player = Draw.image("sprites/characters/pacman/pacman.png", { position: "center", width: 40 });
  player.lives = 3;
  player.move = function (x, y) {
    if (player.staysOnScreenX(player.x + x)) {
      player.x = player.x + x;
    }
    if (player.staysOnScreenY(player.y + y)) {
      player.y = player.y + y
    }
  }

  // cria 5 moedas
  loop(5, function () {
    coins.add(Draw.image("sprites/items/fruits/cherries", { position: "random" }))
  })

  // cria enimigos
  enemy = Draw.image("sprites/characters/ghosts/blinky/left", { x: Game.width - 80, y: 50 })
  enemy.speedX = 2;
  enemy.speedY = 2;

  tung = Draw.image("sprites/characters/skull/left", { x: Game.width - 100, y: 75 })
  tung.speedX = 10
  tung.speedY = 10

  BigCoin = Draw.image("sprites/items/strawberry.png", { position: "random", width: 32 });
  BigCoin.hide();
}



//  ==================================================  WRITE RECIPES
//  YOUR FUNCTIONS  -------------------------------------------------

let touchtung = function () {


  if (!player.isBlinking()) {
    if (player.isTouching(tung)) {
      player.loseLife();
      player.blink(1000);
    }
  }
  if (player.lives < 1) {
    Game.gameOver("GAME OVER")
  }
}

let touchenemy = function () {
  if (player.isTouching(enemy)) {
    Game.gameOver("GAME OVER")
  }
}

let cathcoin = function () {
  if (player.isTouching(coins)) {
    Game.score.add(1);
    player.getTouching(coins).getNewPosition();

    enemy.speedX = enemy.speedX * 1.1;
    enemy.speedY = enemy.speedY * 1.1;
    if (luck()) {
      BigCoin.getNewPosition();
      BigCoin.show(3000);
    }
  }

}



let bounceenemy = function () {

  if (enemy.isOnWallX(enemy.x + enemy.speedX)) {
    enemy.speedX = -enemy.speedX
  }

  if (enemy.isOnWallY(enemy.y + enemy.speedY)) {
    enemy.speedY = -enemy.speedY;
    enemy.speedY = enemy.speedY * 1.1;
  }
}


// BUG: estas funções devem ficar fora de bounceenemy (passa-as para baixo).
let bouncetung = function () {
  if (tung.isOnWallX(tung.x + tung.speedX)) {
    // BUG: trocaste speedX com speedY.
    tung.speedX = -tung.speedX;
  }
  if (tung.isOnWallY(tung.y + tung.speedY)) {
    tung.speedY = -tung.speedY;

  }
}






let catchBigCoin = function () {
  if (player.isTouching(BigCoin)) {
    player.addScore(5);
    BigCoin.getNewPosition();
  }
};










//   
//  RUN FUNCTION  ---------------------------------------------------
let run = function () {
  cathcoin();
  bounceenemy();
  // BUG: touchenemy não está definida; cria a função ou remove isto.
  touchenemy();
  bouncetung();
  touchtung();
  catchBigCoin();
}




//  KEYBOARD FUNCTION  ----------------------------------------------

Keyboard.onHold({
  left: function () {
    player.flipX = false;
    player.move(-30, 0)
  },
  right: function () {
    player.flipX = true;
    player.move(30, 0)
  },
  up: function () {
    player.move(0, -30)
  },
  down: function () {
    player.move(0, 30)
  },

  enter: function () {
    Game.restart();
  }
});


//  ------------------------ DONT CHANGE THIS -----------------------
Game.startGame(start);
Game.onUpdate(run);
