const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');

module.exports = (env = {}) => {
  const browser = env.browser || process.env.TARGET_BROWSER || 'chrome';
  const outputPath = path.resolve(__dirname, 'dist', browser);

  return {
    mode: env.production ? 'production' : 'development',
    devtool: env.production ? false : 'source-map',
    entry: {
      background: './src/background.ts',
      content: './src/content.ts',
      videoBridge: './src/videoBridge.ts',
      pageInterceptor: './src/pageInterceptor.ts',
      workerHost: './src/workerHost.ts',
      gifWorker: './src/gifWorker.ts',
    },
    module: {
      rules: [
        {
          test: /\.ts$/,
          use: 'ts-loader',
          exclude: /node_modules/,
        },
      ],
    },
    resolve: {
      extensions: ['.ts', '.js'],
    },
    output: {
      filename: '[name].js',
      path: outputPath,
      clean: true,
    },
    plugins: [
      new CopyPlugin({
        patterns: [
          {
            from: path.resolve(__dirname, `src/manifest.${browser}.json`),
            to: 'manifest.json',
          },
          {
            from: path.resolve(__dirname, 'src/icons'),
            to: 'icons',
            globOptions: {
              ignore: ['**/icon-512.png'],
            },
          },
          {
            from: path.resolve(__dirname, 'src/_locales'),
            to: '_locales',
          },
          {
            from: path.resolve(__dirname, 'src/workerHost.html'),
            to: 'workerHost.html',
          },
        ],
      }),
    ],
  };
};
