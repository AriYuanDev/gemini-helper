document.addEventListener('DOMContentLoaded', () => {
    const refreshButton = document.getElementById('refresh-btn');
    const iframe = document.querySelector('iframe');

    if (refreshButton && iframe) {
        refreshButton.addEventListener('click', () => {
            // Refresh the iframe
            iframe.src = iframe.src;

            // Optional: Add a visual feedback for the click
            refreshButton.classList.add('spinning');
            setTimeout(() => {
                refreshButton.classList.remove('spinning');
            }, 500);
        });
    }

});
