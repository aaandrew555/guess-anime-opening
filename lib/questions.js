const options = ["Frère Jacques", "Ode to Joy", "Twinkle, Twinkle, Little Star", "Happy Birthday"];

// Offline questions use newly synthesized public-domain melodies
export const demoQuestions = ["Frère Jacques", "Ode to Joy", "Twinkle, Twinkle, Little Star"].map((answer, i) => ({
    id: i + 1, audio: `/audio/track-0${i + 1}.wav`, answer, options, song: answer, artist: "Public-domain melody"
}));
