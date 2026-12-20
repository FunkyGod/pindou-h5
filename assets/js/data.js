/* 拼豆乐园 · 全部关卡数据（唯一数据源）
   原三关：1.0.0 冻结 54/20×22 矩阵的等比居中最近邻 108×108 重构（保留构图/色板/旧 id；不声称新增原画细节），
   冻结旧数据与旧包保留在 artwork/ip50-levels/ 与 dist/xiaohongshu-1.0.0/。
   IP50：由 assets/js/ip50-levels.js 提供 window.PLIP50_LEVELS，支持 108×108 / 144×144 可变尺寸与多色键。
   新开局预填比例：prefillRatio 0.30–0.40（默认 0.35），透明格不计入分母；fillRatio = 1 - prefillRatio。 */
(function (global) {
  'use strict';

  var LEVELS = [
  {
    "id": "bunny12",
    "num": 12,
    "name": "草莓兔",
    "tier": "简单",
    "cols": 108,
    "rows": 108,
    "pattern": [
      "..........WWWWW..............................YYYYY.........YYYYY..............................WWWWW.........",
      "..........WWWWW..............................YYYYY.........YYYYY..............................WWWWW.........",
      "..........WWWWW..............................YYYYY.........YYYYY..............................WWWWW.........",
      "..........WWWWW..............................YYYYY.........YYYYY..............................WWWWW.........",
      "..........WWWWW..............................YYYYY.........YYYYY..............................WWWWW.........",
      ".....WWWWWYYYYYWWWWW..............................YYYYYYYYY..............................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW..............................YYYYYYYYY..............................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW..............................YYYYYYYYY..............................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW..............................YYYYYYYYY..............................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW..............................YYYYYYYYY..............................WWWWWYYYYYWWWW.....",
      "..........WWWWW..........KKKKKKKKKK.......................................KKKKKKKKKK..........WWWWW.........",
      "..........WWWWW..........KKKKKKKKKK.......................................KKKKKKKKKK..........WWWWW.........",
      "..........WWWWW..........KKKKKKKKKK.......................................KKKKKKKKKK..........WWWWW.........",
      "..........WWWWW..........KKKKKKKKKK.......................................KKKKKKKKKK..........WWWWW.........",
      "..........WWWWW..........KKKKKKKKKK.......................................KKKKKKKKKK..........WWWWW.........",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPLLLLLKKKKK.............................KKKKKPPPPPLLLLLKKKKK...................",
      "....................KKKKKPPPPPLLLLLKKKKK.............................KKKKKPPPPPLLLLLKKKKK...................",
      "....................KKKKKPPPPPLLLLLKKKKK.............................KKKKKPPPPPLLLLLKKKKK...................",
      "....................KKKKKPPPPPLLLLLKKKKK.............................KKKKKPPPPPLLLLLKKKKK...................",
      "....................KKKKKPPPPPLLLLLKKKKK.............................KKKKKPPPPPLLLLLKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKK.............................KKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK...................",
      "....................KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK...................",
      "...............KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..............",
      "...............KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..............",
      "...............KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..............",
      "...............KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..............",
      "...............KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..............",
      ".....ggggg.....KKKKKPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPKKKKK.....gggg.....",
      ".....ggggg.....KKKKKPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPKKKKK.....gggg.....",
      ".....ggggg.....KKKKKPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPKKKKK.....gggg.....",
      ".....ggggg.....KKKKKPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPKKKKK.....gggg.....",
      ".....ggggg.....KKKKKPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKPPPPPPPPPPKKKKK.....gggg.....",
      ".....GGGGGgggggKKKKKLLLLLLLLLLKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKLLLLLLLLLLKKKKKgggggGGGG.....",
      ".....GGGGGgggggKKKKKLLLLLLLLLLKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKLLLLLLLLLLKKKKKgggggGGGG.....",
      ".....GGGGGgggggKKKKKLLLLLLLLLLKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKLLLLLLLLLLKKKKKgggggGGGG.....",
      ".....GGGGGgggggKKKKKLLLLLLLLLLKKKKKKKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKKKKKKKLLLLLLLLLLKKKKKgggggGGGG.....",
      ".....gggggGGGGGKKKKKPPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPPKKKKKGGGGGgggg.....",
      ".....gggggGGGGGKKKKKPPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPPKKKKKGGGGGgggg.....",
      ".....gggggGGGGGKKKKKPPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPPKKKKKGGGGGgggg.....",
      ".....gggggGGGGGKKKKKPPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPPKKKKKGGGGGgggg.....",
      ".....gggggGGGGGKKKKKPPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPWWWWWWWWWWWWWWWWWWWWPPPPPPPPPPKKKKKGGGGGgggg.....",
      ".....GGGGGggggg.....KKKKKPPPPPWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWPPPPPKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKPPPPPWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWPPPPPKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKPPPPPWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWPPPPPKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKPPPPPWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWPPPPPKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKPPPPPWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWPPPPPKKKKK.....gggggGGGG.....",
      ".....gggggGGGGG..........KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPKKKKK..........GGGGGgggg.....",
      ".....GGGGGggggg....................KKKKKGGGGGGGGGGGGGGGGGGGGGGGGGGGGGKKKKK....................gggggGGGG.....",
      ".....GGGGGggggg....................KKKKKGGGGGGGGGGGGGGGGGGGGGGGGGGGGGKKKKK....................gggggGGGG.....",
      ".....GGGGGggggg....................KKKKKGGGGGGGGGGGGGGGGGGGGGGGGGGGGGKKKKK....................gggggGGGG.....",
      ".....GGGGGggggg....................KKKKKGGGGGGGGGGGGGGGGGGGGGGGGGGGGGKKKKK....................gggggGGGG.....",
      ".....GGGGGggggg....................KKKKKGGGGGGGGGGGGGGGGGGGGGGGGGGGGGKKKKK....................gggggGGGG.....",
      ".....gggggGGGGG..........KKKKKKKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKKKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKKKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKKKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKKKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKKKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKKKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKKKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKKKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKKKKKKK..........GGGGGgggg.....",
      ".....GGGGGggggg.....KKKKKRRRRRRRRRRYYYYYRRRRRRRRRRRRRRYYYYYRRRRRRRRRRRRRRRYYYYYRRRRRKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKRRRRRRRRRRYYYYYRRRRRRRRRRRRRRYYYYYRRRRRRRRRRRRRRRYYYYYRRRRRKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKRRRRRRRRRRYYYYYRRRRRRRRRRRRRRYYYYYRRRRRRRRRRRRRRRYYYYYRRRRRKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKRRRRRRRRRRYYYYYRRRRRRRRRRRRRRYYYYYRRRRRRRRRRRRRRRYYYYYRRRRRKKKKK.....gggggGGGG.....",
      ".....GGGGGggggg.....KKKKKRRRRRRRRRRYYYYYRRRRRRRRRRRRRRYYYYYRRRRRRRRRRRRRRRYYYYYRRRRRKKKKK.....gggggGGGG.....",
      ".....gggggGGGGG..........KKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKK..........GGGGGgggg.....",
      ".....gggggGGGGG..........KKKKKRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRKKKKK..........GGGGGgggg.....",
      "..........WWWWW...............KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK...............WWWWW.........",
      "..........WWWWW...............KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK...............WWWWW.........",
      "..........WWWWW...............KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK...............WWWWW.........",
      "..........WWWWW...............KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK...............WWWWW.........",
      "..........WWWWW...............KKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKKK...............WWWWW.........",
      ".....WWWWWYYYYYWWWWW.....................................................................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW.....................................................................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW.....................................................................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW.....................................................................WWWWWYYYYYWWWW.....",
      ".....WWWWWYYYYYWWWWW.....................................................................WWWWWYYYYYWWWW.....",
      "..........WWWWW...............................................................................WWWWW.........",
      "..........WWWWW...............................................................................WWWWW.........",
      "..........WWWWW...............................................................................WWWWW.........",
      "..........WWWWW...............................................................................WWWWW.........",
      "..........WWWWW...............................................................................WWWWW.........",
      ".....gggggGGGGGgggggGGGGGggggggggggGGGGGgggggGGGGGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGG.....",
      ".....gggggGGGGGgggggGGGGGggggggggggGGGGGgggggGGGGGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGG.....",
      ".....gggggGGGGGgggggGGGGGggggggggggGGGGGgggggGGGGGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGG.....",
      ".....gggggGGGGGgggggGGGGGggggggggggGGGGGgggggGGGGGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGGGgggggGGGG....."
    ],
    "palette": {
      "K": {
        "hex": "#6A2E29",
        "name": "可可棕"
      },
      "P": {
        "hex": "#FF95BC",
        "name": "草莓粉"
      },
      "L": {
        "hex": "#FFD2E4",
        "name": "樱花粉"
      },
      "W": {
        "hex": "#FFF7E8",
        "name": "奶油白"
      },
      "R": {
        "hex": "#FF5788",
        "name": "草莓红"
      },
      "G": {
        "hex": "#8FDB44",
        "name": "嫩芽绿"
      },
      "g": {
        "hex": "#54A832",
        "name": "深叶绿"
      },
      "Y": {
        "hex": "#FFD036",
        "name": "蜂蜜金"
      }
    },
    "fillRatio": 0.65,
    "prefillRatio": 0.35,
    "sourceType": "legacy_matrix_reconstruction",
    "sourcePath": "dist/xiaohongshu-1.0.0/bundle/critical/js/data.js",
    "sourceHash": "9151d068fd1db0ff3fce557086d226adcd82260f3c6d533a9c5f097d84fe87d3",
    "sourceDimensions": [
      20,
      22
    ],
    "reconstruction": {
      "method": "nearest-neighbor aspect-preserving resample centered on transparent 108-square",
      "contentBounds": [
        5,
        0,
        98,
        108
      ],
      "newOriginalDetailsRecovered": false
    },
    "resolutionReason": "旧矩阵等比例重构至108，保留原构图与色板；无独立高清原画，不声称恢复额外细节。",
    "acceptance": "accepted_as_legacy_matrix_reconstruction",
    "matrixSha256": "bcbfb35d8b4fc226d5da0e4f3762dbe0bbba3c350c5eee22dd3a21553fbd0a18",
    "visualReview": {
      "accepted": true,
      "scope": "Preserved legacy composition/palette/face only; not recovered original high-resolution detail.",
      "finding": "兔耳、双棕眼、奶白口鼻区、草莓红底及绿叶均保留；原20×22粗像素造型仍明显，108格只是重构。居中等比映射导致局部旧格复制为4或5格，不新增睫毛、鼻线或原画细节。",
      "evidence": "art-stage/bunny12-comparison.png",
      "fullWidthCss": 400,
      "detailCellCss": 8,
      "canvasDpr": 2
    }
  },
  {
    "id": "sakura13",
    "num": 13,
    "name": "樱花兔兔",
    "tier": "简单",
    "cols": 108,
    "rows": 108,
    "pattern": [
      "............................................................................................................",
      "............................................................................................................",
      "....................................................KKKKKKKKKK..............................................",
      "....................................................KKKKKKKKKK..............................................",
      "................................................KKKKKKKKKKKKKKKK............................................",
      "................................................KKKKKKKKKKKKKKKK............................................",
      "..............................................KKKKKKPPPPPPPPPPKKKK..........................................",
      "..............................................KKKKKKPPPPPPPPPPKKKK..........................................",
      "............................................KKKKLLLLPPPPPPPPPPKKKK..........................................",
      "............................................KKKKLLLLPPPPPPPPPPKKKK..........................................",
      "..........................................KKKKLLHHPPPPRRRRRRPPPPKK..........................................",
      "..........................................KKKKLLHHPPPPRRRRRRPPPPKK..........................................",
      "..........................................KKKKLLPPPPRRRRRRRRPPPPKK..................KKKKKKKKKKKKKK..........",
      "..........................................KKKKLLPPPPRRRRRRRRPPPPKK..................KKKKKKKKKKKKKK..........",
      "........................................KKKKLLHHPPRRLLLLRRRRPPPPKK............KKKKKKKKKKKKKKKKKKKKKK........",
      "........................................KKKKLLHHPPRRLLLLRRRRPPPPKK............KKKKKKKKKKKKKKKKKKKKKK........",
      "........................................KKLLHHPPRRLLHHLLRRRRPPPPKK..........KKKKKKKKKKPPHHHHLLPPKKKKKK......",
      "........................................KKLLHHPPRRLLHHLLRRRRPPPPKK..........KKKKKKKKKKPPHHHHLLPPKKKKKK......",
      "......................................KKLLHHPPRRLLHHLLLLRRRRPPPPKK......KKKKKKKKKKLLHHHHLLLLPPPPPPKKKKKK....",
      "......................................KKLLHHPPRRLLHHLLLLRRRRPPPPKK......KKKKKKKKKKLLHHHHLLLLPPPPPPKKKKKK....",
      "......................................KKLLPPRRLLLLHHLLLLRRDDPPKKKK....KKKKKKKKLLLLHHLLRRRRRRRRRRPPPPKKKK....",
      "......................................KKLLPPRRLLLLHHLLLLRRDDPPKKKK....KKKKKKKKLLLLHHLLRRRRRRRRRRPPPPKKKK....",
      "....................................KKLLHHPPRRLLHHLLLLRRRRDDPPKKKK..KKKKKKPPLLHHLLPPRRRRRRLLLLLLRRPPKKKK....",
      "....................................KKLLHHPPRRLLHHLLLLRRRRDDPPKKKK..KKKKKKPPLLHHLLPPRRRRRRLLLLLLRRPPKKKK....",
      "....................................KKLLPPRRLLLLHHLLLLRRRRPPPPKK..DDKKKKPPLLHHLLRRRRHHHHHHLLLLLLRRPPKKKK....",
      "....................................KKLLPPRRLLLLHHLLLLRRRRPPPPKK..DDKKKKPPLLHHLLRRRRHHHHHHLLLLLLRRPPKKKK....",
      "..................................KKKKLLPPRRLLHHLLLLRRRRDDPPKKKKKKDDKKKKPPLLLLRRRRHHHHLLLLLLLLRRPPPPKKKK....",
      "..................................KKKKLLPPRRLLHHLLLLRRRRDDPPKKKKKKDDKKKKPPLLLLRRRRHHHHLLLLLLLLRRPPPPKKKK....",
      "..................................KKPPPPRRLLLLHHLLLLRRRRDDPPKKKKDDDDKKPPLLPPRRRRHHLLLLLLLLLLRRPPPPKKKK......",
      "..................................KKPPPPRRLLLLHHLLLLRRRRDDPPKKKKDDDDKKPPLLPPRRRRHHLLLLLLLLLLRRPPPPKKKK......",
      "..................................KKPPPPRRLLLLLLLLRRRRDDPPKKKKKKDDDDPPPPLLLLLLHHLLLLLLLLDDRRPPPPPPKKKK......",
      "..................................KKPPPPRRLLLLLLLLRRRRDDPPKKKKKKDDDDPPPPLLLLLLHHLLLLLLLLDDRRPPPPPPKKKK......",
      "............gggggg................KKPPPPRRLLLLLLRRRRRRDDPPKKKKDDDDPPPPLLLLLLLLLLLLLLLLDDRRPPPPPPKKKK........",
      "............gggggg................KKPPPPRRLLLLLLRRRRRRDDPPKKKKDDDDPPPPLLLLLLLLLLLLLLLLDDRRPPPPPPKKKK........",
      "..........gggggggggggggg..........KKPPPPRRLLRRRRRRRRPPPPKKKKDDDDPPDDDDLLLLLLLLLLDDDDRRPPPPPPKKKKKK..........",
      "..........gggggggggggggg..........KKPPPPRRLLRRRRRRRRPPPPKKKKDDDDPPDDDDLLLLLLLLLLDDDDRRPPPPPPKKKKKK..........",
      "..........ggGGGGGGDDLLDDgg........KKPPPPRRRRRRRRRRPPPPPPKKKKDDPPDDLLLLLLLLPPLLLLLLLLDDPPPPPPKKKK............",
      "..........ggGGGGGGDDLLDDgg........KKPPPPRRRRRRRRRRPPPPPPKKKKDDPPDDLLLLLLLLPPLLLLLLLLDDPPPPPPKKKK............",
      "..........ggGGDDDDLLHHLLDDKK......KKPPPPRRRRRRRRRRPPPPPPPPPPPPDDLLLLLLPPHHPPHHPPLLLLLLDDKKKKKK..............",
      "..........ggGGDDDDLLHHLLDDKK......KKPPPPRRRRRRRRRRPPPPPPPPPPPPDDLLLLLLPPHHPPHHPPLLLLLLDDKKKKKK..............",
      "..........ggDDLLLLHHPPLLLLLLKK....KKPPPPRRRRRRRRPPPPPPPPPPPPPPDDLLLLPPHHWWWWPPHHPPLLLLDDKKKK................",
      "..........ggDDLLLLHHPPLLLLLLKK....KKPPPPRRRRRRRRPPPPPPPPPPPPPPDDLLLLPPHHWWWWPPHHPPLLLLDDKKKK................",
      "..........ggLLLLHHPPYYPPLLLLLL....KKPPPPPPPPPPPPPPPPPPPPPPPPPPDDLLLLPPPPWWWWYYPPPPLLLLKK....................",
      "..........ggLLLLHHPPYYPPLLLLLL....KKPPPPPPPPPPPPPPPPPPPPPPPPPPDDLLLLPPPPWWWWYYPPPPLLLLKK....................",
      "..........ggLLLLPPRROOYYPPLLLLggKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPDDLLLLPPRRYYOORRLLLLKK......................",
      "..........ggLLLLPPRROOYYPPLLLLggKKKKPPPPPPPPPPPPPPPPPPPPPPPPPPPPDDLLLLPPRRYYOORRLLLLKK......................",
      "............ggLLPPPPYYPPRRLLggDDDDKKPPPPPPLLLLLLLLLLLLPPPPPPPPPPDDLLLLPPPPPPPPPPLLLLKK......................",
      "............ggLLPPPPYYPPRRLLggDDDDKKPPPPPPLLLLLLLLLLLLPPPPPPPPPPDDLLLLPPPPPPPPPPLLLLKK......................",
      "..............LLLLPPLLPPLLLLDDDDDDPPPPPPLLLLLLLLLLLLHHHHLLLLPPPPKKLLLLLLPPLLRRLLLLLLKK......................",
      "..............LLLLPPLLPPLLLLDDDDDDPPPPPPLLLLLLLLLLLLHHHHLLLLPPPPKKLLLLLLPPLLRRLLLLLLKK......................",
      "..............KKLLLLDDLLLLDDDDDDPPPPPPPPLLLLLLLLHHHHHHLLLLLLLLLLKKLLLLLLLLLLLLLLLLLLKK......................",
      "..............KKLLLLDDLLLLDDDDDDPPPPPPPPLLLLLLLLHHHHHHLLLLLLLLLLKKLLLLLLLLLLLLLLLLLLKK......................",
      "................KKKKKKDDDDDDDDPPPPPPLLLLLLLLLLHHHHLLLLLLLLLLLLLLLLDDLLLLLLDDLLLLLLKK............gggggggggg..",
      "................KKKKKKDDDDDDDDPPPPPPLLLLLLLLLLHHHHLLLLLLLLLLLLLLLLDDLLLLLLDDLLLLLLKK............gggggggggg..",
      "......................KKKKKKPPPPLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLDDDDDDLLDDDDDDDDKK......ggggggggggggMM..",
      "......................KKKKKKPPPPLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLDDDDDDLLDDDDDDDDKK......ggggggggggggMM..",
      "..ggggggggggggggggggggKKKKPPPPLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLPPKK....ggggggggGGGGMMgg..",
      "..ggggggggggggggggggggKKKKPPPPLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLPPKK....ggggggggGGGGMMgg..",
      "..ggMMGGGGGGGGGGGGGGKKKKKKPPLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLPPKKggggggMMGGGGMMGGgg..",
      "..ggMMGGGGGGGGGGGGGGKKKKKKPPLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLPPKKggggggMMGGGGMMGGgg..",
      "..ggggMMGGMMMMGGGGGGKKKKKKLLLLLLLLLLLLKKKKKKLLLLLLLLLLLLLLLLLLKKKKKKLLLLLLLLLLLLLLLLLLKKggggGGMMGGMMGGGGgg..",
      "..ggggMMGGMMMMGGGGGGKKKKKKLLLLLLLLLLLLKKKKKKLLLLLLLLLLLLLLLLLLKKKKKKLLLLLLLLLLLLLLLLLLKKggggGGMMGGMMGGGGgg..",
      "..ggggMMMMGGMMGGGGGGKKKKPPLLLLLLLLLLKKKKLLLLKKKKLLLLLLLLLLLLKKKKLLLLKKKKLLLLLLLLLLLLLLKKKKGGMMGGGGMMMMgggg..",
      "..ggggMMMMGGMMGGGGGGKKKKPPLLLLLLLLLLKKKKLLLLKKKKLLLLLLLLLLLLKKKKLLLLKKKKLLLLLLLLLLLLLLKKKKGGMMGGGGMMMMgggg..",
      "....ggggggMMMMGGGGGGKKKKKKKKLLLLLLKKKKWWWWWWWWKKKKLLLLLLLLKKKKWWWWWWWWKKKKLLLLWWWWLLLLLLKKMMMMGGGGMMMMgg....",
      "....ggggggMMMMGGGGGGKKKKKKKKLLLLLLKKKKWWWWWWWWKKKKLLLLLLLLKKKKWWWWWWWWKKKKLLLLWWWWLLLLLLKKMMMMGGGGMMMMgg....",
      "....ggggMMggMMGGGGGGKKKKKKKKKKWWWWHHWWWWWWWWWWWWKKWWWWWWWWWWKKWWWWWWWWWWWWHHWWWWWWWWLLLLKKGGggMMGGgggggg....",
      "....ggggMMggMMGGGGGGKKKKKKKKKKWWWWHHWWWWWWWWWWWWKKWWWWWWWWWWKKWWWWWWWWWWWWHHWWWWWWWWLLLLKKGGggMMGGgggggg....",
      "......ggggMMggMMGGKKKKLLLLLLKKKKHHHHLLPPWWWWWWWWWWWWWWWWWWWWWWWWWWLLPPLLHHPPPPPPWWWWWWLLKKMMggMMGGgggg......",
      "......ggggMMggMMGGKKKKLLLLLLKKKKHHHHLLPPWWWWWWWWWWWWWWWWWWWWWWWWWWLLPPLLHHPPPPPPWWWWWWLLKKMMggMMGGgggg......",
      "........ggggggggMMKKLLLLLLLLLLKKLLPPRRPPLLWWWWWWDDWWWWDDWWWWWWWWWWLLPPRRPPLLPPPPPPWWWWLLKKGGMMgggggg........",
      "........ggggggggMMKKLLLLLLLLLLKKLLPPRRPPLLWWWWWWDDWWWWDDWWWWWWWWWWLLPPRRPPLLPPPPPPWWWWLLKKGGMMgggggg........",
      "..........ggDDDDDDLLLLLLLLLLLLLLLLLLPPPPWWWWWWWWKKRRRRKKWWWWWWWWWWWWPPPPLLPPLLPPWWWWWWLLLLLLgggggg..........",
      "..........ggDDDDDDLLLLLLLLLLLLLLLLLLPPPPWWWWWWWWKKRRRRKKWWWWWWWWWWWWPPPPLLPPLLPPWWWWWWLLLLLLgggggg..........",
      "..........KKLLLLLLLLLLPPPPPPLLLLLLLLLLDDWWWWWWWWKKPPPPKKWWWWWWWWWWWWWWWWWWWWWWWWWWWWLLLLLLLLLL..............",
      "..........KKLLLLLLLLLLPPPPPPLLLLLLLLLLDDWWWWWWWWKKPPPPKKWWWWWWWWWWWWWWWWWWWWWWWWWWWWLLLLLLLLLL..............",
      "........KKLLLLLLHHHHHHLLLLPPPPLLLLLLLLLLDDWWWWWWWWDDDDWWWWWWWWWWWWWWWWWWWWWWWWDDDDLLLLLLLLLLLLLLKKKK........",
      "........KKLLLLLLHHHHHHLLLLPPPPLLLLLLLLLLDDWWWWWWWWDDDDWWWWWWWWWWWWWWWWWWWWWWWWDDDDLLLLLLLLLLLLLLKKKK........",
      "......KKLLLLLLHHHHHHLLPPPPPPPPPPPPLLLLLLLLDDWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWDDDDLLLLLLHHHHHHLLLLLLDDKK......",
      "......KKLLLLLLHHHHHHLLPPPPPPPPPPPPLLLLLLLLDDWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWDDDDLLLLLLHHHHHHLLLLLLDDKK......",
      "......KKLLLLHHLLPPPPRRYYYYYYPPPPPPPPLLLLLLDDWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWDDDDLLLLLLHHPPHHHHLLPPLLLLDDKK....",
      "......KKLLLLHHLLPPPPRRYYYYYYPPPPPPPPLLLLLLDDWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWDDDDLLLLLLHHPPHHHHLLPPLLLLDDKK....",
      "......KKLLLLHHLLPPPPRRWWWWYYYYRRPPPPLLLLLLDDWWWWWWWWWWWWWWWWWWWWWWWWWWWWLLDDLLLLLLHHPPYYRRRRPPPPLLLLLLDDgg..",
      "......KKLLLLHHLLPPPPRRWWWWYYYYRRPPPPLLLLLLDDWWWWWWWWWWWWWWWWWWWWWWWWWWWWLLDDLLLLLLHHPPYYRRRRPPPPLLLLLLDDgg..",
      "......KKLLLLHHPPPPPPYYWWWWYYOOPPRRPPHHLLLLDDLLLLWWWWWWWWWWWWWWWWLLLLLLLLLLDDLLLLPPPPYYWWWWYYYYPPPPHHLLDDgg..",
      "......KKLLLLHHPPPPPPYYWWWWYYOOPPRRPPHHLLLLDDLLLLWWWWWWWWWWWWWWWWLLLLLLLLLLDDLLLLPPPPYYWWWWYYYYPPPPHHLLDDgg..",
      "........KKLLLLHHPPPPYYYYOOOOYYRRPPHHLLLLDDDDKKLLLLLLLLLLLLLLLLLLLLKKKKKKKKDDDDLLPPPPYYWWWWYYOORRPPHHDDDDgggg",
      "........KKLLLLHHPPPPYYYYOOOOYYRRPPHHLLLLDDDDKKLLLLLLLLLLLLLLLLLLLLKKKKKKKKDDDDLLPPPPYYWWWWYYOORRPPHHDDDDgggg",
      "..........KKLLHHPPPPPPYYYYRRPPPPPPLLLLDDPPDDKKKKKKKKKKKKKKKKKKKKKKKKLLKKKKPPDDDDLLPPYYRRYYOORRPPRRPPHHgggg..",
      "..........KKLLHHPPPPPPYYYYRRPPPPPPLLLLDDPPDDKKKKKKKKKKKKKKKKKKKKKKKKLLKKKKPPDDDDLLPPYYRRYYOORRPPRRPPHHgggg..",
      "..........KKLLLLPPPPPPRRRRPPPPPPHHLLLLDDPPPPLLLLLLKKKKKKKKKKKKKKKKLLLLLLKKDDDDDDHHPPPPYYRRYYRRPPPPHHLLgg....",
      "..........KKLLLLPPPPPPRRRRPPPPPPHHLLLLDDPPPPLLLLLLKKKKKKKKKKKKKKKKLLLLLLKKDDDDDDHHPPPPYYRRYYRRPPPPHHLLgg....",
      "..........KKLLLLHHPPRRPPPPPPRRHHLLLLLLDDPPPPPPLLLLLLLLLLLLLLKKLLLLLLPPLLLLLLDDLLLLHHPPPPLLPPRRPPPPLLKK......",
      "..........KKLLLLHHPPRRPPPPPPRRHHLLLLLLDDPPPPPPLLLLLLLLLLLLLLKKLLLLLLPPLLLLLLDDLLLLHHPPPPLLPPRRPPPPLLKK......",
      "..........KKLLLLLLLLPPRRPPRRLLLLLLLLLLDDPPPPPPLLLLLLLLLLLLLLLLLLLLPPYYPPLLLLLLLLLLLLLLLLPPRRPPHHLLLLKK......",
      "..........KKLLLLLLLLPPRRPPRRLLLLLLLLLLDDPPPPPPLLLLLLLLLLLLLLLLLLLLPPYYPPLLLLLLLLLLLLLLLLPPRRPPHHLLLLKK......",
      "..........KKDDLLLLLLLLPPDDPPLLLLLLLLDDDDPPPPPPPPPPLLLLLLLLLLLLLLPPYYYYYYPPLLLLDDLLLLLLLLDDLLLLLLLLDDKK......",
      "..........KKDDLLLLLLLLPPDDPPLLLLLLLLDDDDPPPPPPPPPPLLLLLLLLLLLLLLPPYYYYYYPPLLLLDDLLLLLLLLDDLLLLLLLLDDKK......",
      "............KKDDLLLLLLDDDDDDLLLLLLDDDDPPPPPPPPPPPPPPPPLLLLLLLLLLPPPPYYOOPPLLPPDDDDLLLLDDDDDDLLLLDDKK........",
      "............KKDDLLLLLLDDDDDDLLLLLLDDDDPPPPPPPPPPPPPPPPLLLLLLLLLLPPPPYYOOPPLLPPDDDDLLLLDDDDDDLLLLDDKK........",
      "..............KKDDDDDDDDggDDDDDDDDDDDDDDDDDDPPPPPPPPPPPPPPPPPPLLLLPPLLPPLLLLDDDDDDDDDDDDggDDDDKKKK..........",
      "..............KKDDDDDDDDggDDDDDDDDDDDDDDDDDDPPPPPPPPPPPPPPPPPPLLLLPPLLPPLLLLDDDDDDDDDDDDggDDDDKKKK..........",
      "................KKKKKKggggggDDDDDDggggggDDDDKKKKKKKKKKKKKKKKKKKKLLLLKKLLLLKKgggggggggggggggggg..............",
      "................KKKKKKggggggDDDDDDggggggDDDDKKKKKKKKKKKKKKKKKKKKLLLLKKLLLLKKgggggggggggggggggg..............",
      "........................ggggggggggggggggggggggKKKKKKKKKKKKKKKKggKKKKKKKKKKgggggggggggggg....................",
      "........................ggggggggggggggggggggggKKKKKKKKKKKKKKKKggKKKKKKKKKKgggggggggggggg....................",
      "............................................................................................................",
      "............................................................................................................"
    ],
    "palette": {
      "K": {
        "hex": "#6A2E29",
        "name": "可可棕"
      },
      "P": {
        "hex": "#F68CB8",
        "name": "樱粉"
      },
      "L": {
        "hex": "#FFC7DF",
        "name": "浅樱粉"
      },
      "W": {
        "hex": "#FFF7E8",
        "name": "奶油白"
      },
      "R": {
        "hex": "#E95991",
        "name": "桃花粉"
      },
      "G": {
        "hex": "#8FDB44",
        "name": "嫩芽绿"
      },
      "g": {
        "hex": "#54A832",
        "name": "深叶绿"
      },
      "Y": {
        "hex": "#FFD036",
        "name": "花蕊黄"
      },
      "D": {
        "hex": "#A44E70",
        "name": "胭脂影"
      },
      "H": {
        "hex": "#FFE6EF",
        "name": "花瓣粉"
      },
      "M": {
        "hex": "#BCED77",
        "name": "新叶绿"
      },
      "O": {
        "hex": "#F4A436",
        "name": "花蕊橙"
      }
    },
    "fillRatio": 0.65,
    "prefillRatio": 0.35,
    "sourceType": "legacy_matrix_reconstruction",
    "sourcePath": "dist/xiaohongshu-1.0.0/bundle/critical/js/data.js",
    "sourceHash": "02286694ff9a50a42c466b3f95f82f829d9b1b13d3c295e08e375d7154a775d0",
    "sourceDimensions": [
      54,
      54
    ],
    "reconstruction": {
      "method": "nearest-neighbor aspect-preserving resample centered on transparent 108-square",
      "contentBounds": [
        0,
        0,
        108,
        108
      ],
      "newOriginalDetailsRecovered": false
    },
    "resolutionReason": "旧矩阵等比例重构至108，保留原构图与色板；无独立高清原画，不声称恢复额外细节。",
    "acceptance": "accepted_as_legacy_matrix_reconstruction",
    "matrixSha256": "c95e1f6908e207b43a85183b3583b6841ed52dff35b0db3344f7f1b8de19e888",
    "visualReview": {
      "accepted": true,
      "scope": "Preserved legacy composition/palette/face only; not recovered original high-resolution detail.",
      "finding": "双长耳、闭眼弧、粉腮、花蕊、绿叶及棕色边线保留；108平色与54基线大形一致，balanced近景圆润可辨且未产生白网。旧有像素阶梯仍存在。",
      "evidence": "art-stage/sakura13-comparison.png",
      "fullWidthCss": 400,
      "detailCellCss": 8,
      "canvasDpr": 2
    }
  },
  {
    "id": "whale14",
    "num": 14,
    "name": "海洋鲸鲸",
    "tier": "普通",
    "cols": 108,
    "rows": 108,
    "pattern": [
      "............................................................................................................",
      "............................................................................................................",
      "............................................................................................................",
      "............................................................................................................",
      "............................................................................................................",
      "............................................................................................................",
      "..............IIIIII................................................IIIIII..................................",
      "..............IIIIII................................................IIIIII..................................",
      "..........IIIIbbbbbbIIII....................yyyyyyyy..............IIWWWWIIII................................",
      "..........IIIIbbbbbbIIII....................yyyyyyyy..............IIWWWWIIII................................",
      "..........IIbbWWbbbbbbII....................yyYYWWyy..............IIWWWWbbII................................",
      "..........IIbbWWbbbbbbII....................yyYYWWyy..............IIWWWWbbII................................",
      "........IIbbWWWWWWbbbbbbII..yyyyyyyy......yyyyWWWWWWyy............IIIIbbIIII................................",
      "........IIbbWWWWWWbbbbbbII..yyyyyyyy......yyyyWWWWWWyy............IIIIbbIIII................................",
      "........IIbbbbWWbbbbbbbbII..yyyyYYyyyy....yyYYYYWWYYyy....yyyyyy....IIIIII..................................",
      "........IIbbbbWWbbbbbbbbII..yyyyYYyyyy....yyYYYYWWYYyy....yyyyyy....IIIIII..................................",
      "........IIbbbbbbbbbbbbbbII..yyyyYYYYYYyyyyyyYYYYYYYYyyyyyyyyYYYYyy..........................................",
      "........IIbbbbbbbbbbbbbbII..yyyyYYYYYYyyyyyyYYYYYYYYyyyyyyyyYYYYyy..........................................",
      "..........IIbbbbbbbbbbII......yyYYWWWWYYyyWWYYYYYYYYYYyyWWyyYYYYyy................NNNNNNNN..................",
      "..........IIbbbbbbbbbbII......yyYYWWWWYYyyWWYYYYYYYYYYyyWWyyYYYYyy................NNNNNNNN..................",
      "..........IIIIbbbbbbIIII......yyyyYYYYWWYYYYyyRRyyYYYYyyYYYYYYyyyy..............NNNNNNNNNNNNNN........NNNNNN",
      "..........IIIIbbbbbbIIII......yyyyYYYYWWYYYYyyRRyyYYYYyyYYYYYYyyyy..............NNNNNNNNNNNNNN........NNNNNN",
      "..............IIIIII............yyYYYYYYYYYYyyRRPPRRyyYYYYYYYYyy................NNIIIIIIIIIINNNN....NNIIIINN",
      "..............IIIIII............yyYYYYYYYYYYyyRRPPRRyyYYYYYYYYyy................NNIIIIIIIIIINNNN....NNIIIINN",
      "................................yyYYYYYYYYYYYYyyRRyyYYYYYYYYYYyy................NNIIbbBBBBBBIINNNN..NNIIIINN",
      "................................yyYYYYYYYYYYYYyyRRyyYYYYYYYYYYyy................NNIIbbBBBBBBIINNNN..NNIIIINN",
      "................................yyyyYYYYYYYYYYYYyyYYYYYYYYYYyy..................NNIIBBHHBBBBBBIINNNNIIIIIINN",
      "................................yyyyYYYYYYYYYYYYyyYYYYYYYYYYyy..................NNIIBBHHBBBBBBIINNNNIIIIIINN",
      "......IIIIII....................NNyyyyyyyyyyyyyyyyyyyyYYYYYYyyNNNN..............NNIIBBBBHHBBBBBBIINNIIbbIINN",
      "......IIIIII....................NNyyyyyyyyyyyyyyyyyyyyYYYYYYyyNNNN..............NNIIBBBBHHBBBBBBIINNIIbbIINN",
      "....IIWWWWIIII................NNNNNNNNIIIIIIIIIIIIIIIIyyyyyyIIIINNNNNN..........NNIIIIBBBBHHBBBBIINNbbIIIINN",
      "....IIWWWWIIII................NNNNNNNNIIIIIIIIIIIIIIIIyyyyyyIIIINNNNNN..........NNIIIIBBBBHHBBBBIINNbbIIIINN",
      "....IIWWWWbbII............NNNNNNIIIIIIBBBBBBbbbbbbbbbbbbBBBBBBIIIINNNNNNNN......NNNNIIBBBBBBbbBBBBbbIIIIIINN",
      "....IIWWWWbbII............NNNNNNIIIIIIBBBBBBbbbbbbbbbbbbBBBBBBIIIINNNNNNNN......NNNNIIBBBBBBbbBBBBbbIIIIIINN",
      "....IIIIbbIIII..........NNNNNNIIIIBBbbBBBBHHHHHHHHHHHHbbbbbbbbbbBBIIIINNNNNN......NNNNIIIIBBBBBBBBIIIIIINN..",
      "....IIIIbbIIII..........NNNNNNIIIIBBbbBBBBHHHHHHHHHHHHbbbbbbbbbbBBIIIINNNNNN......NNNNIIIIBBBBBBBBIIIIIINN..",
      "......IIIIII..........NNNNIIIIbbBBbbbbHHHHHHHHHHHHHHHHHHbbbbbbbbBBbbIIIINNNNNN......NNNNIIIIIIIIIIIIIIIINN..",
      "......IIIIII..........NNNNIIIIbbBBbbbbHHHHHHHHHHHHHHHHHHbbbbbbbbBBbbIIIINNNNNN......NNNNIIIIIIIIIIIIIIIINN..",
      "....................NNNNIIBBbbbbbbbbbbHHHHHHHHHHHHHHbbbbbbbbbbbbbbBBBBIIIIIINNNN......NNNNNNNNIIIIIIIINN....",
      "....................NNNNIIBBbbbbbbbbbbHHHHHHHHHHHHHHbbbbbbbbbbbbbbBBBBIIIIIINNNN......NNNNNNNNIIIIIIIINN....",
      "..................NNNNIIbbbbbbbbHHHHHHHHbbbbbbbbbbbbbbbbBBBBBBBBBBbbbbBBBBIIIINN............IIBBIIIINN......",
      "..................NNNNIIbbbbbbbbHHHHHHHHbbbbbbbbbbbbbbbbBBBBBBBBBBbbbbBBBBIIIINN............IIBBIIIINN......",
      "................NNNNIIBBBBbbbbHHHHbbbbbbbbBBBBBBBBBBBBBBBBBBBBBBBBBBBBbbBBIIIINNNN..........IIBBIIIINN......",
      "................NNNNIIBBBBbbbbHHHHbbbbbbbbBBBBBBBBBBBBBBBBBBBBBBBBBBBBbbBBIIIINNNN..........IIBBIIIINN......",
      "..............NNNNIIBBbbbbHHHHbbbbBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIIIINNNN..........IIBBIINN......",
      "..............NNNNIIBBbbbbHHHHbbbbBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIIIINNNN..........IIBBIINN......",
      "............NNNNIIBBbbbbbbHHbbbbBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIIIINNNN..........IIBBIINN......",
      "............NNNNIIBBbbbbbbHHbbbbBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIIIINNNN..........IIBBIINN......",
      "............NNIIIIbbbbBBNNNNNNBBBBBBBBBBBBBBBBBBBBNNNNNNBBBBBBBBBBBBBBBBBBBBBBIIIINNNN......NNIIBBIINN......",
      "............NNIIIIbbbbBBNNNNNNBBBBBBBBBBBBBBBBBBBBNNNNNNBBBBBBBBBBBBBBBBBBBBBBIIIINNNN......NNIIBBIINN......",
      "..........NNNNIIBBbbBBNNNNBBNNNNBBBBBBBBBBBBBBBBNNNNBBNNNNBBBBBBBBBBBBBBBBBBBBIIIIIINN......IIBBIIIINN......",
      "..........NNNNIIBBbbBBNNNNBBNNNNBBBBBBBBBBBBBBBBNNNNBBNNNNBBBBBBBBBBBBBBBBBBBBIIIIIINN......IIBBIIIINN......",
      "..........NNIIBBBBBBNNNNBBBBBBNNNNBBBBBBBBBBBBNNNNBBBBBBNNNNBBBBBBBBBBBBBBBBBBBBIIIINNNN..NNBBBBIIIINN......",
      "..........NNIIBBBBBBNNNNBBBBBBNNNNBBBBBBBBBBBBNNNNBBBBBBNNNNBBBBBBBBBBBBBBBBBBBBIIIINNNN..NNBBBBIIIINN......",
      "....ggggggNNIIBBBBBBNNBBBBBBBBBBNNBBBBBBBBBBNNBBBBBBBBBBNNNNBBBBBBBBBBBBBBBBBBBBBBIIIINNNNIIBBBBIIIINNgggggg",
      "....ggggggNNIIBBBBBBNNBBBBBBBBBBNNBBBBBBBBBBNNBBBBBBBBBBNNNNBBBBBBBBBBBBBBBBBBBBBBIIIINNNNIIBBBBIIIINNgggggg",
      "..ggggggggNNBBBBBBPPHHPPBBBBBBBBBBNNBBBBBBNNBBBBBBBBBBBBPPHHPPBBBBBBBBBBBBBBBBBBBBIIIIIINNIIIIIIIINNNNgggggg",
      "..ggggggggNNBBBBBBPPHHPPBBBBBBBBBBNNBBBBBBNNBBBBBBBBBBBBPPHHPPBBBBBBBBBBBBBBBBBBBBIIIIIINNIIIIIIIINNNNgggggg",
      "..ggGGGGggNNIIBBPPPPPPPPPPBBBBBBBBNNRRRRPPNNBBBBBBBBBBPPPPPPPPPPBBBBBBBBBBBBBBBBBBBBIIIIIIIIIIIIIINNggGGGGgg",
      "..ggGGGGggNNIIBBPPPPPPPPPPBBBBBBBBNNRRRRPPNNBBBBBBBBBBPPPPPPPPPPBBBBBBBBBBBBBBBBBBBBIIIIIIIIIIIIIINNggGGGGgg",
      "..ggGGGGggNNIIBBBBPPPPPPWWWWWWWWWWWWNNPPNNWWBBBBBBBBBBBBPPPPPPNNNNBBBBBBBBBBBBBBBBBBBBIIIIIIIIIIIINNggGGGGgg",
      "..ggGGGGggNNIIBBBBPPPPPPWWWWWWWWWWWWNNPPNNWWBBBBBBBBBBBBPPPPPPNNNNBBBBBBBBBBBBBBBBBBBBIIIIIIIIIIIINNggGGGGgg",
      "..ggggGGGGNNccccccWWWWWWWWWWWWWWWWWWWWNNWWWWWWWWWWWWWWBBBBBBBBBBBBNNNNNNBBBBBBBBBBBBBBIIIIIIccccccNNggGGGGgg",
      "..ggggGGGGNNccccccWWWWWWWWWWWWWWWWWWWWNNWWWWWWWWWWWWWWBBBBBBBBBBBBNNNNNNBBBBBBBBBBBBBBIIIIIIccccccNNggGGGGgg",
      "..ggggGGGGccccPPccccWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBBBbbbbBBBBNNBBBBBBBBBBBBIIIIccccPPccccggGGGGgg",
      "..ggggGGGGccccPPccccWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBBBbbbbBBBBNNBBBBBBBBBBBBIIIIccccPPccccggGGGGgg",
      "..ggggGGGGccPPPPPPccWWWWccccccWWWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBbbHHHHbbbbBBNNBBBBBBBBBBIIIIccPPPPPPccccccccgg",
      "..ggggGGGGccPPPPPPccWWWWccccccWWWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBbbHHHHbbbbBBNNBBBBBBBBBBIIIIccPPPPPPccccccccgg",
      "..ggggGGGGccRRPPRRccWWccccPPccccWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBbbHHHHbbbbBBIINNBBBBBBIIIIIIccRRPPRRccccPPcccc",
      "..ggggGGGGccRRPPRRccWWccccPPccccWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBbbHHHHbbbbBBIINNBBBBBBIIIIIIccRRPPRRccccPPcccc",
      "..ccccccGGccRRPPRRccWWccPPPPPPccWWWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBbbbbbbBBBBIIIIccccccIIIIIIccRRPPRRccPPPPPPcc",
      "..ccccccGGccRRPPRRccWWccPPPPPPccWWWWWWWWWWWWWWWWWWWWWWWWWWNNBBBBbbbbbbBBBBIIIIccccccIIIIIIccRRPPRRccPPPPPPcc",
      "ccccPPRRccGGccPPRRRRccccRRPPRRccWWWWWWWWWWWWWWWWWWWWWWWWWWNNNNBBBBbbBBBBBBIIIIccPPRRccIIccRRRRPPccccRRPPRRcc",
      "ccccPPRRccGGccPPRRRRccccRRPPRRccWWWWWWWWWWWWWWWWWWWWWWWWWWNNNNBBBBbbBBBBBBIIIIccPPRRccIIccRRRRPPccccRRPPRRcc",
      "ccPPPPPPRRGGccRRPPRRccccPPRRccWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWNNNNBBIIBBBBIIIIccPPPPPPRRIIccRRPPRRccccPPRRcc..",
      "ccPPPPPPRRGGccRRPPRRccccPPRRccWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWNNNNBBIIBBBBIIIIccPPPPPPRRIIccRRPPRRccccPPRRcc..",
      "ccRRPPPPRRRRccRRPPRRccRRPPRRccHHHHHHWWWWWWWWWWWWWWWWWWWWWWWWWWNNNNBBBBIIIIIIccRRPPPPRRRRccRRPPRRccPPRRRRcc..",
      "ccRRPPPPRRRRccRRPPRRccRRPPRRccHHHHHHWWWWWWWWWWWWWWWWWWWWWWWWWWNNNNBBBBIIIIIIccRRPPPPRRRRccRRPPRRccPPRRRRcc..",
      "..ccRRPPRRRRRRRRRRPPRRPPRRRRccWWHHbbHHHHHHHHHHHHHHHHHHHHbbbbbbbbNNNNNNNNNNbbbbccRRRRPPRRRRPPRRRRRRRRRRRRcc..",
      "..ccRRPPRRRRRRRRRRPPRRPPRRRRccWWHHbbHHHHHHHHHHHHHHHHHHHHbbbbbbbbNNNNNNNNNNbbbbccRRRRPPRRRRPPRRRRRRRRRRRRcc..",
      "....ggRRPPRRRRRRRRRRRRRRRRRRNNNNWWWWyybbbbbbbbHHHHHHHHbbbbbbbbbbbbbbbbbbbbbbNNNNNNRRRRPPRRPPRRRRRRRRRRRRgg..",
      "....ggRRPPRRRRRRRRRRRRRRRRRRNNNNWWWWyybbbbbbbbHHHHHHHHbbbbbbbbbbbbbbbbbbbbbbNNNNNNRRRRPPRRPPRRRRRRRRRRRRgg..",
      "......ggRRPPRRRRRRRRRRRRRRcc..NNNNyyYYIIIIbbbbbbbbbbbbbbbbbbbbbbbbbbIINNNNNNNN......RRRRRRPPRRRRRRRRRRcc....",
      "......ggRRPPRRRRRRRRRRRRRRcc..NNNNyyYYIIIIbbbbbbbbbbbbbbbbbbbbbbbbbbIINNNNNNNN......RRRRRRPPRRRRRRRRRRcc....",
      "......ggggRRRRRRRRRRRRcccc........YYYYyyNNNNNNNNNNNNNNNNNNcccccccccccccc............ggRRRRRRRRRRRRccccgg....",
      "......ggggRRRRRRRRRRRRcccc........YYYYyyNNNNNNNNNNNNNNNNNNcccccccccccccc............ggRRRRRRRRRRRRccccgg....",
      "......ggggggRRRRRRRRccgggg......yyYYYYYYSSSSNNNNNNNNNNNNccccPPPPPPPPPPPPcccccc......ggggRRRRRRRRccgggggg....",
      "......ggggggRRRRRRRRccgggg......yyYYYYYYSSSSNNNNNNNNNNNNccccPPPPPPPPPPPPcccccc......ggggRRRRRRRRccgggggg....",
      "........ggggccRRRRRRccSSyyYYYYYYYYYYWWYYYYYYYYyySSSSSSccccPPPPPPWWPPPPWWPPPPccccSSSSSSSSccRRRRRRccgggg......",
      "........ggggccRRRRRRccSSyyYYYYYYYYYYWWYYYYYYYYyySSSSSSccccPPPPPPWWPPPPWWPPPPccccSSSSSSSSccRRRRRRccgggg......",
      "........ggggccRRRRRRccSSSSSSYYYYYYWWWWWWYYYYSSSSSSSSSSccPPPPPPPPWWPPWWPPPPPPPPPPHHSSSSSSccRRRRRRccgggg......",
      "........ggggccRRRRRRccSSSSSSYYYYYYWWWWWWYYYYSSSSSSSSSSccPPPPPPPPWWPPWWPPPPPPPPPPHHSSSSSSccRRRRRRccgggg......",
      "..........ggSSSSVVVVVVVVVVSSSSYYYYYYWWYYYYSSSSSSSSSSccccPPRRPPWWPPPPWWPPWWPPPPRRPPSSSSSSSSSSSSSSSSgggg......",
      "..........ggSSSSVVVVVVVVVVSSSSYYYYYYWWYYYYSSSSSSSSSSccccPPRRPPWWPPPPWWPPWWPPPPRRPPSSSSSSSSSSSSSSSSgggg......",
      "........yySSSSVVVVVVVVVVVVVVSSYYYYYYYYYYYYSSSSSSSSSSccHHRRPPWWPPPPWWPPPPWWPPPPWWRRPPVVVVVVSSSSSSSSSSyy......",
      "........yySSSSVVVVVVVVVVVVVVSSYYYYYYYYYYYYSSSSSSSSSSccHHRRPPWWPPPPWWPPPPWWPPPPWWRRPPVVVVVVSSSSSSSSSSyy......",
      "........yyyyvvvvVVVVVVVVVVvvvvYYYYYYYYYYYYSSSSSSSSSSccRRPPWWPPPPPPWWPPPPWWPPPPRRPPPPVVVVVVVVSSSSSSyyyy......",
      "........yyyyvvvvVVVVVVVVVVvvvvYYYYYYYYYYYYSSSSSSSSSSccRRPPWWPPPPPPWWPPPPWWPPPPRRPPPPVVVVVVVVSSSSSSyyyy......",
      "........yyyyyyvvvvvvvvvvvvvvyyYYyySSSSSSYYyySSSSSSSSSSccRRRRPPWWPPWWPPWWPPWWPPRRPPccVVVVVVvvvvSSyyyyyy......",
      "........yyyyyyvvvvvvvvvvvvvvyyYYyySSSSSSYYyySSSSSSSSSSccRRRRPPWWPPWWPPWWPPWWPPRRPPccVVVVVVvvvvSSyyyyyy......",
      "............yyyyvvvvvvvvvvSSyySSSSSSSSSSSSyySSSSSSSSSSSSccRRRRRRPPPPRRPPPPRRRRRRRRvvvvvvvvvvyyyyyy..........",
      "............yyyyvvvvvvvvvvSSyySSSSSSSSSSSSyySSSSSSSSSSSSccRRRRRRPPPPRRPPPPRRRRRRRRvvvvvvvvvvyyyyyy..........",
      "................yyyyyyyyyyyyyyyyyySSSSSSSSSSSSSSSSSSSSSSSSSSccccccccccccccccccyyvvvvvvvvvvyyyy..............",
      "................yyyyyyyyyyyyyyyyyySSSSSSSSSSSSSSSSSSSSSSSSSSccccccccccccccccccyyvvvvvvvvvvyyyy..............",
      "......................yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy....................",
      "......................yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy....................",
      "....................................yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy..................................",
      "....................................yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy.................................."
    ],
    "palette": {
      "N": {
        "hex": "#2C3977",
        "name": "深海蓝"
      },
      "B": {
        "hex": "#53A4EC",
        "name": "海洋蓝"
      },
      "b": {
        "hex": "#A3D9FA",
        "name": "浅海蓝"
      },
      "I": {
        "hex": "#3976CC",
        "name": "深蓝"
      },
      "W": {
        "hex": "#FFF7E6",
        "name": "奶油白"
      },
      "P": {
        "hex": "#FFA4C8",
        "name": "珊瑚粉"
      },
      "R": {
        "hex": "#FF6AA5",
        "name": "珊瑚红"
      },
      "c": {
        "hex": "#D63F7D",
        "name": "深珊瑚"
      },
      "Y": {
        "hex": "#FFD13A",
        "name": "蜂蜜金"
      },
      "y": {
        "hex": "#E8981A",
        "name": "暗金"
      },
      "G": {
        "hex": "#86DB44",
        "name": "海草绿"
      },
      "g": {
        "hex": "#3C9B46",
        "name": "深海草"
      },
      "K": {
        "hex": "#6A2E29",
        "name": "贝壳棕"
      },
      "V": {
        "hex": "#B58CF7",
        "name": "贝壳紫"
      },
      "v": {
        "hex": "#7A52C8",
        "name": "深紫"
      },
      "S": {
        "hex": "#F5D5A0",
        "name": "沙滩沙"
      },
      "H": {
        "hex": "#D6F3FF",
        "name": "海沫蓝"
      }
    },
    "fillRatio": 0.65,
    "prefillRatio": 0.35,
    "sourceType": "legacy_matrix_reconstruction",
    "sourcePath": "dist/xiaohongshu-1.0.0/bundle/critical/js/data.js",
    "sourceHash": "9950ccb621453203623820651e526ea6b592a6e69ef313b48bdd87eacfdadfd4",
    "sourceDimensions": [
      54,
      54
    ],
    "reconstruction": {
      "method": "nearest-neighbor aspect-preserving resample centered on transparent 108-square",
      "contentBounds": [
        0,
        0,
        108,
        108
      ],
      "newOriginalDetailsRecovered": false
    },
    "resolutionReason": "旧矩阵等比例重构至108，保留原构图与色板；无独立高清原画，不声称恢复额外细节。",
    "acceptance": "accepted_as_legacy_matrix_reconstruction",
    "matrixSha256": "6a0b38a82002c02c902e2934c9d1f74d2f55f8b638c4a4bed62ca1579cf7ec88",
    "visualReview": {
      "accepted": true,
      "scope": "Preserved legacy composition/palette/face only; not recovered original high-resolution detail.",
      "finding": "鲸背、尾鳍、皇冠、闭眼弧、奶白肚皮和珊瑚色系保留；蓝色层次与粉色前景分离，balanced局部不盖住眼线，未添加原图不存在的细节。",
      "evidence": "art-stage/whale14-comparison.png",
      "fullWidthCss": 400,
      "detailCellCss": 8,
      "canvasDpr": 2
    }
  }
];

  /* ---------------- 关卡字段归一化 ---------------- */
  function normalizePattern(raw, cols) {
    var rows = null;
    if (Array.isArray(raw)) {
      rows = raw.map(function (row) {
        if (typeof row === 'string') return row;
        return Array.isArray(row) ? row.join('') : '';
      });
    } else if (typeof raw === 'string') {
      if (raw.indexOf('\n') >= 0) rows = raw.replace(/\r/g, '').split('\n');
      else if (cols && raw.length % cols === 0) {
        rows = [];
        for (var off = 0; off < raw.length; off += cols) rows.push(raw.slice(off, off + cols));
      } else rows = [raw];
    }
    if (!rows || !rows.length) return null;
    var width = cols || rows[0].length;
    if (!width) return null;
    for (var r = 0; r < rows.length; r++) if (rows[r].length !== width) return null;
    return rows;
  }

  function normalizePalette(raw, rows) {
    if (!raw || typeof raw !== 'object') return null;
    var palette = {}, used = {};
    Object.keys(raw).forEach(function (key) {
      if (!/^[A-Za-z0-9]$/.test(key)) return;
      var color = raw[key];
      if (!color || typeof color !== 'object') return;
      var hex = String(color.hex || '').trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
      palette[key] = { hex: hex.toUpperCase(), name: String(color.name || key) };
    });
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < rows[r].length; c++) {
        var ch = rows[r].charAt(c);
        if (ch === '.') continue;
        if (!palette[ch]) return null;
        used[ch] = true;
      }
    }
    var out = {};
    Object.keys(palette).forEach(function (key) { if (used[key]) out[key] = palette[key]; });
    return out;
  }

  function normalizeCredit(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var credit = {}, hasContent = false;
    Object.keys(raw).forEach(function (key) {
      var value = raw[key];
      if (typeof value === 'string') {
        if (value.trim()) { credit[key] = value.trim(); hasContent = true; }
      } else if (typeof value === 'boolean' || typeof value === 'number') {
        credit[key] = value;
        if (value === true || (typeof value === 'number' && isFinite(value))) hasContent = true;
      }
    });
    return hasContent ? credit : null;
  }

  function normalizeRatios(raw) {
    var prefill = Number(raw.prefillRatio);
    if (!(prefill >= 0.30 && prefill <= 0.40)) {
      var fill = Number(raw.fillRatio);
      if (fill >= 0.60 && fill <= 0.70) prefill = 1 - fill;
      else prefill = 0.35;
    }
    prefill = Math.round(prefill * 10000) / 10000;
    return { prefillRatio: prefill, fillRatio: Math.round((1 - prefill) * 10000) / 10000 };
  }

  function normalizeClassic(list) {
    if (!Array.isArray(list)) return LEVELS;
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var raw = list[i];
      if (!raw || typeof raw !== 'object') continue;
      var rows = normalizePattern(raw.pattern, Number(raw.cols) || 0);
      if (!rows) continue;
      var palette = normalizePalette(raw.palette, rows);
      if (!palette) continue;
      var ratios = normalizeRatios(raw);
      var lv = {};
      Object.keys(raw).forEach(function (k) { if (k !== 'pattern' && k !== 'palette') lv[k] = raw[k]; });
      lv.cols = rows[0].length; lv.rows = rows.length;
      lv.pattern = rows; lv.palette = palette;
      lv.prefillRatio = ratios.prefillRatio; lv.fillRatio = ratios.fillRatio;
      out.push(lv);
    }
    return out.length ? out : LEVELS;
  }

  /* 可选：经典关数据也可由外部经典脚本提供 window.PL_CLASSIC_LEVELS 覆盖（便于后续构建器拆分） */
  if (Array.isArray(global.PL_CLASSIC_LEVELS)) {
    LEVELS = normalizeClassic(global.PL_CLASSIC_LEVELS);
  } else {
    LEVELS = normalizeClassic(LEVELS);
  }

  /* ---------------- IP50 关卡接入（由 assets/js/ip50-levels.js 提供 window.PLIP50_LEVELS） ----------------
     追加在原 3 关之后，保持原有索引 0..2 不变。支持 cols/rows、多色键、faceBounds、credit 等合同字段。 */
  function appendIP50Levels() {
    var rawList = global.PLIP50_LEVELS;
    if (!Array.isArray(rawList)) return;
    var seen = {};
    LEVELS.forEach(function (lv) { seen[lv.id] = true; });
    for (var i = 0; i < rawList.length; i++) {
      var raw = rawList[i];
      if (!raw || typeof raw !== 'object') continue;
      var sourceId = Number(raw.sourceId);
      var id = typeof raw.id === 'string' && raw.id ? raw.id : ('ip50-' + (isFinite(sourceId) ? (sourceId < 10 ? '0' : '') + sourceId : i + 1));
      if (seen[id]) continue;
      var rawCols = Number(raw.cols) || 0;
      var rawRows = Number(raw.rows) || 0;
      var pattern = normalizePattern(raw.pattern, rawCols);
      if (!pattern) { if (global.console) console.warn('[PLData] skip invalid IP50 pattern:', id); continue; }
      if (rawCols && pattern[0].length !== rawCols) { if (global.console) console.warn('[PLData] skip IP50 cols mismatch:', id); continue; }
      if (rawRows && pattern.length !== rawRows) { if (global.console) console.warn('[PLData] skip IP50 rows mismatch:', id); continue; }
      var palette = normalizePalette(raw.palette, pattern);
      if (!palette) { if (global.console) console.warn('[PLData] skip invalid IP50 palette:', id); continue; }
      var num = Number(raw.num);
      if (!isFinite(num)) num = 15 + i;
      var ratios = normalizeRatios(raw);
      var level = {
        id: id,
        num: num,
        name: String(raw.name || raw.title || id),
        tier: String(raw.tier || '普通'),
        cols: pattern[0].length,
        rows: pattern.length,
        prefillRatio: ratios.prefillRatio,
        fillRatio: ratios.fillRatio,
        palette: palette,
        pattern: pattern,
        commercial: raw.commercial !== false,
        sourceId: isFinite(sourceId) ? sourceId : i + 1
      };
      if (Array.isArray(raw.faceBounds) && raw.faceBounds.length === 4) {
        var fb = raw.faceBounds.map(Number);
        if (fb.every(isFinite) && fb[2] > 0 && fb[3] > 0) level.faceBounds = fb;
      }
      if (raw.resolutionReason) level.resolutionReason = String(raw.resolutionReason);
      if (raw.sourceHash) level.sourceHash = String(raw.sourceHash);
      if (raw.matrixSha256) level.matrixSha256 = String(raw.matrixSha256);
      if (raw.sourceType) level.sourceType = String(raw.sourceType);
      if (raw.acceptance) level.acceptance = String(raw.acceptance);
      if (raw.reconstruction && typeof raw.reconstruction === 'object') level.reconstruction = raw.reconstruction;
      var credit = normalizeCredit(raw.credit);
      if (credit) level.credit = credit;
      LEVELS.push(level);
      seen[id] = true;
    }
  }
  appendIP50Levels();

  global.PLData = {
    LEVELS: LEVELS,
    RES: { reward: 0 }
  };
})(window);
