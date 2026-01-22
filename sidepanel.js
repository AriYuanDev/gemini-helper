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

    const container = document.getElementById('timeline-container');
    const toggleBtn = document.getElementById('timeline-toggle');
    const list = document.getElementById('timeline-list');

    // Toggle Sidebar
    toggleBtn.addEventListener('click', () => {
        container.classList.toggle('expanded');
    });

    // Listen for messages from runtime (relayed from content script)
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message.type === 'GEMINI_TIMELINE_UPDATE') {
            renderTimeline(message.data);
        }
    });
});

function renderTimeline(items) {
    const list = document.getElementById('timeline-list');
    list.innerHTML = ''; // Clear current

    if (!items || items.length === 0) {
        list.innerHTML = '<div class="timeline-item" style="color:#aaa; justify-content:center;">No history</div>';
        return;
    }

    items.forEach(item => {
        const el = document.createElement('div');
        el.className = 'timeline-item';
        // Icon based on role
        // Styled badge icons matching main page
        const isUser = item.role === 'user';
        const iconStyle = isUser
            ? 'background: linear-gradient(135deg, #34a853, #0f9d58); color: white;'
            : 'background: linear-gradient(135deg, #4285f4, #1a73e8); color: white;';
        const iconChar = isUser ? 'U' : '✦';

        el.innerHTML = `
            <span class="icon" style="${iconStyle} width:20px; height:20px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:10px; font-weight:600;">${iconChar}</span>
            <span class="text" title="${item.text}">${item.text}</span>
        `;

        el.addEventListener('click', () => {
            // Highlight active
            document.querySelectorAll('.timeline-item').forEach(i => i.classList.remove('active'));
            el.classList.add('active');

            // Send scroll command to active tab/iframe
            // We need to send to the tab that matches the context
            // Since sidepanel can see the tab, we try sending to all tabs or relies on runtime relay?
            // Actually, side panel script runs in its own context.
            // We need to tell the content script in the iframe to scroll.
            // Since the iframe is on the same origin (if we are lucky) NO, it is 'gemini.google.com'.
            // Pass message via chrome.runtime to the specific tab content script.

            // However, we just need to broadcast, generic 'scroll_to' might work if we have tabId.
            // But we don't easily have tabId here. 
            // Better approach: Use chrome.tabs.query to find the active gemini tab?
            // OR: The content script sent the message, maybe we can capture tabId from sender?
            // Yes, let's store tabId from the update message.
        });

        // Improve click handler to use closure for item.id
        el.onclick = () => {
            document.querySelectorAll('.timeline-item').forEach(i => i.classList.remove('active'));
            el.classList.add('active');

            // Dispatch message
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                // Fallback: try sending to all gemini tabs? 
                // Simple approach: chrome.runtime.sendMessage and let background relay? 
                // Or send to the iframe content script? 
                // We can use storage to communicate or just broadcast.

                // Let's try sending to the active tab first (scenario: SidePanel alongside Tab)
                if (tabs[0]) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        action: 'scrollTo',
                        id: item.id
                    });
                }
            });
        };

        list.appendChild(el);
    });
}
