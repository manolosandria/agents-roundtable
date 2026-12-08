// Adjuntar por selector, portapapeles o arrastre.
const pastedFiles = clipboard => {
  const direct = [...(clipboard?.files || [])];
  // Las capturas de pantalla a veces solo llegan en items.
  return direct.length ? direct : [...(clipboard?.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
};

function bindDrop(form, attachments) {
  form.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    form.classList.add('drag');
  });
  form.addEventListener('dragleave', event => { if (!form.contains(event.relatedTarget)) form.classList.remove('drag'); });
  form.addEventListener('drop', event => {
    form.classList.remove('drag');
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    attachments.add([...event.dataTransfer.files]);
  });
}

export function bindFiles({ picker, prompt, form }, attachments) {
  picker.addEventListener('change', event => {
    attachments.add([...event.target.files]);
    event.target.value = '';
  });
  prompt.addEventListener('paste', event => {
    const files = pastedFiles(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    attachments.add(files);
  });
  bindDrop(form, attachments);
}
