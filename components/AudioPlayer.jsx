import { useRef, useState } from "react";

// Try each media source before declaring the opening unavailable
export default function AudioPlayer({ current, audio, answered, onReady, onUnavailable }) {
    const sources = current.sources?.length ? current.sources : [current.audio];
    const [sourceIndex, setSourceIndex] = useState(0);
    const failedSources = useRef(new Set());

    // Ignore duplicate errors and move to the next source silently
    function handleError(event) {
        if (answered || event.currentTarget !== audio.current || failedSources.current.has(sourceIndex)) return;

        failedSources.current.add(sourceIndex);
        onReady(false);

        if (sourceIndex + 1 < sources.length) {
            setSourceIndex(sourceIndex + 1);
        } else {
            onUnavailable();
        }
    }

    return (
        <audio
            key={sourceIndex}
            ref={audio}
            src={sources[sourceIndex]}
            controls
            autoPlay={!answered}
            preload="auto"
            className="audio-player"
            aria-label="Mystery track audio"
            onCanPlay={() => onReady(true)}
            onError={handleError}
        />
    );
}
