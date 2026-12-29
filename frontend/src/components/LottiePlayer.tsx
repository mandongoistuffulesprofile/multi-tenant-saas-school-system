import React from "react";

type LottiePlayerProps = {
  src: string;
  autoplay?: boolean;
  loop?: boolean;
  progress?: number;
  style?: React.CSSProperties;
  title?: string;
};

const LottiePlayer: React.FC<LottiePlayerProps> = ({ src, autoplay, loop, progress, style, title }) => {
  return React.createElement("lottie-player", {
    src,
    autoplay: autoplay ? "" : undefined,
    loop: loop ? "" : undefined,
    progress: progress !== undefined ? String(progress) : undefined,
    style,
    title,
  });
};

export default LottiePlayer;