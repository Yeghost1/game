let story = null;

async function init() {
  const res = await fetch('story.json');
  story = await res.json();
  
  // 更新标题
  document.getElementById('chat-header').textContent = story.characters.linxia.name;
  
  // 开始第一条
  playNode('msg_1');
}

function playNode(nodeId) {
  const node = story.nodes[nodeId];
  const choiceBar = document.getElementById('choice-bar');
  choiceBar.innerHTML = '';
  
  if (!node) return;

  if (node.type === 'choice') {
    node.choices.forEach(item => {
      const btn = document.createElement('button');
      btn.textContent = item.label;
      btn.onclick = () => {
        appendBubble('player', item.label);
        playNode(item.nextId);
      };
      choiceBar.appendChild(btn);
    });
    return;
  }

  appendBubble(node.sender === 'player' ? 'player' : 'npc', node.content, true);

  if (node.nextId) {
    setTimeout(() => {
      playNode(node.nextId);
    }, 1000);
  }
}

function appendBubble(role, content, isHtml = false) {
  const box = document.getElementById('chat-box');
  const div = document.createElement('div');
  div.className = `msg ${role}`;

  if (isHtml) {
    div.innerHTML = content;
  } else {
    div.textContent = content;
  }

  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

init();
