// 글쓰기 툴바: 선택한 글자를 태그로 감쌉니다. 인라인 스크립트 없이 이 파일만 씁니다.
(function () {
  var textarea = document.getElementById('post-body');
  var toolbar = document.getElementById('editor-toolbar');
  if (!textarea || !toolbar) return;

  function wrap(before, after) {
    var start = textarea.selectionStart;
    var end = textarea.selectionEnd;
    var value = textarea.value;
    textarea.value = value.slice(0, start) + before + value.slice(start, end) + after + value.slice(end);
    textarea.focus();
    textarea.setSelectionRange(start + before.length, end + before.length);
  }

  var buttons = [
    ['굵게', function () { wrap('<b>', '</b>'); }],
    ['기울임', function () { wrap('<i>', '</i>'); }],
    ['링크', function () {
      var url = window.prompt('링크 주소', 'https://');
      if (url) wrap('<a href="' + url.replace(/"/g, '&quot;') + '">', '</a>');
    }],
    ['이미지', function () {
      var url = window.prompt('이미지 주소', 'https://');
      if (url) wrap('<img src="' + url.replace(/"/g, '&quot;') + '" alt="', '">');
    }],
    ['목록', function () { wrap('<ul>\n<li>', '</li>\n</ul>'); }],
    ['인용', function () { wrap('<blockquote>', '</blockquote>'); }],
  ];

  buttons.forEach(function (entry) {
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = entry[0];
    button.addEventListener('click', entry[1]);
    toolbar.appendChild(button);
  });
})();
