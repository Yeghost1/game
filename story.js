{
  "characters": {
    "linxia": {
      "name": "林夏"
    }
  },
  "nodes": {
    "msg_1": {
      "sender": "npc",
      "content": "你终于忙完了？今天出门前让你带的伞带了吗？",
      "nextId": "choice_1"
    },
    "choice_1": {
      "type": "choice",
      "choices": [
        {
          "label": "带了，我办事你还不放心吗",
          "nextId": "msg_safe"
        },
        {
          "label": "哎呀，出门太急给忘了...",
          "nextId": "msg_rain"
        }
      ]
    },
    "msg_safe": {
      "sender": "npc",
      "content": "算你识相，外面快下暴雨了，你赶紧找个地方避避。",
      "nextId": null
    },
    "msg_rain": {
      "sender": "npc",
      "content": "就知道你会忘！站在原地别动，我正好在附近，给你送伞过来。",
      "nextId": null
    }
  }
}
