10:45:25.182 Running build in Washington, D.C., USA (East) – iad1
10:45:25.183 Build machine configuration: 2 cores, 8 GB
10:45:25.247 Cloning github.com/ateoariirai-cyber/tradegenius-ai (Branch: main, Commit: fbe89af)
10:45:25.708 Cloning completed: 460.000ms
10:45:26.076 Restored build cache from previous deployment (Cqq3eQDKsduEix854EhtCU2KsL6J)
10:45:27.085 Running "vercel build"
10:45:27.097 Vercel CLI 69.8.0
10:45:27.418 Installing dependencies...
10:45:28.092 npm warn Unknown env config "cache-dir". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.
10:45:29.455 
10:45:29.455 up to date in 2s
10:45:29.455 
10:45:29.456 4 packages are looking for funding
10:45:29.456   run `npm fund` for details
10:45:29.493 Detected Next.js version: 14.2.35
10:45:29.499 Running "npm run build"
10:45:29.610 npm warn Unknown env config "cache-dir". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.
10:45:29.629 
10:45:29.632 > tradegenius-ai@0.1.0 build
10:45:29.632 > next build
10:45:29.632 
10:45:30.531   ▲ Next.js 14.2.35
10:45:30.532 
10:45:30.548    Creating an optimized production build ...
10:45:33.116 Failed to compile.
10:45:33.116 
10:45:33.119 ./app/dashboard-ia/page.js
10:45:33.119 Error: 
10:45:33.124   x Unexpected eof
10:45:33.124      ,-[/vercel/build/app/dashboard-ia/page.js:617:1]
10:45:33.124  617 | 
10:45:33.124  618 |           <GoldFlowProfile symbol={symbol} />
10:45:33.124  619 | 
10:45:33.124  620 |           <div className
10:45:33.124      :                         ^
10:45:33.124      `----
10:45:33.124 
10:45:33.124 Caused by:
10:45:33.124     Syntax Error
10:45:33.124 
10:45:33.124 Import trace for requested module:
10:45:33.124 ./app/dashboard-ia/page.js
10:45:33.124 
10:45:33.134 
10:45:33.135 > Build failed because of webpack errors
10:45:33.169 Error: [BUILD_UTILS_SPAWN_1] Command "npm run build" exited with 1
