import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, ScrollView, SafeAreaView, Dimensions, StatusBar, PermissionsAndroid, Platform, Image } from 'react-native';
import { Activity, Gauge, Zap, Car, Sliders, BarChart, Route } from 'lucide-react-native';
import { LineChart } from 'react-native-chart-kit';
let bleManager = null;
let isBleSupported = false;
try {
  const { BleManager } = require('react-native-ble-plx');
  bleManager = new BleManager();
  isBleSupported = true;
} catch (e) {
  console.log("BLE is not supported in this environment (e.g. Expo Go / Web). Simulation fallback active.");
}

const safeDecode = (b64) => {
  try {
    if (typeof global.atob === 'function') {
      return global.atob(b64);
    }
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const str = b64.replace(/[^A-Za-z0-9+/]/g, '');
    let out = '', buf = 0, bits = 0;
    for (let i = 0; i < str.length; i++) {
      buf = (buf << 6) | chars.indexOf(str.charAt(i));
      bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((buf >> bits) & 0xff); }
    }
    return out;
  } catch(e) { return ''; }
};

const safeEncode = (str) => {
  try {
    if (typeof global.btoa === 'function') return global.btoa(str);
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let s = String(str), out = '', buf = 0, bits = 0;
    for (let i = 0; i < s.length; i++) {
      buf = (buf << 8) | s.charCodeAt(i); bits += 8;
      while (bits >= 6) { bits -= 6; out += chars.charAt((buf >> bits) & 0x3f); }
    }
    if (bits > 0) { out += chars.charAt((buf << (6 - bits)) & 0x3f); out += bits === 2 ? '==' : '='; }
    return out;
  } catch(e) { return ''; }
};

const { width } = Dimensions.get('window');
const chartWidth = width - 40;

const colors = {
  bg: '#0F172A', card: '#1E293B', textMain: '#F8FAFC', textMuted: '#94A3B8',
  accent: '#0EA5E9', sport: '#EF4444', comfort: '#10B981', track: '#F59E0B',
};

const MAX_HISTORY = 15;
const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const TX_CHARACTERISTIC_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const RX_CHARACTERISTIC_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";

export default function App() {
  const [telemetry, setTelemetry] = useState({
    distanceCm: 15.0,
    travelFL: 15.0,
    travelFR: 15.0,
    travelRL: 15.0,
    travelRR: 15.0,
    accX: 0.0,
    accY: 0.0,
    resultant: 0.0,
    velocity: 0.0,
    stateID: 0,
    pwmRF: 8,
    pwmLF: 8,
    pwmRR: 8,
    pwmLR: 8,
  });

  const [history, setHistory] = useState({
    velocity: Array(MAX_HISTORY).fill(0),
    acceleration: Array(MAX_HISTORY).fill(0),
    distance: Array(MAX_HISTORY).fill(15),
  });

  const [driveMode, setDriveMode] = useState('Auto');
  const [manualStiffnessRF, setManualStiffnessRF] = useState(4);
  const [manualStiffnessLF, setManualStiffnessLF] = useState(4);
  const [manualStiffnessRR, setManualStiffnessRR] = useState(4);
  const [manualStiffnessLR, setManualStiffnessLR] = useState(4);
  const [manualStiffnessAll, setManualStiffnessAll] = useState(4);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('Disconnected');
  const [blePacketCount, setBlePacketCount] = useState(0);
  const connectedDevice = useRef(null);
  const smoothedDistance = useRef(15.0);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [sessionPoints, setSessionPoints] = useState([]);
  const [savedSessions, setSavedSessions] = useState([]);
  const [selectedSession, setSelectedSession] = useState(null);
  const [sessionName, setSessionName] = useState('');
  const [showSaveModal, setShowSaveModal] = useState(false);
  
  const isRecordingRef = useRef(false);
  const recordingTimer = useRef(null);

  useEffect(() => {
    isRecordingRef.current = isRecording;
    if (isRecording) {
      setRecordingDuration(0);
      recordingTimer.current = setInterval(() => {
        setRecordingDuration(d => d + 1);
      }, 1000);
    } else {
      if (recordingTimer.current) {
        clearInterval(recordingTimer.current);
        recordingTimer.current = null;
      }
    }
    return () => {
      if (recordingTimer.current) {
        clearInterval(recordingTimer.current);
      }
    };
  }, [isRecording]);

  const startRecording = () => {
    setSessionPoints([]);
    setIsRecording(true);
  };

  const stopRecording = () => {
    setIsRecording(false);
    if (sessionPoints.length > 0) {
      setShowSaveModal(true);
      const dateStr = new Date().toLocaleTimeString();
      setSessionName(`Test_Run_${dateStr.replace(/:/g, '-')}`);
    }
  };

  const saveSession = () => {
    if (sessionPoints.length === 0) return;
    
    const speeds = sessionPoints.map(p => p.speed);
    const resultants = sessionPoints.map(p => p.resultant);
    const travels = sessionPoints.map(p => p.travel);
    
    const maxSpeed = Math.max(...speeds);
    const maxG = Math.max(...resultants);
    const minTravel = Math.min(...travels);
    const maxTravel = Math.max(...travels);
    
    const newSession = {
      id: Date.now().toString(),
      name: sessionName || `Run_${Date.now()}`,
      timestamp: new Date().toLocaleString(),
      duration: Math.round(sessionPoints.length * 0.2),
      pointsCount: sessionPoints.length,
      data: sessionPoints,
      stats: {
        maxSpeed,
        maxG,
        minTravel,
        maxTravel,
        avgTravel: travels.reduce((a, b) => a + b, 0) / travels.length
      }
    };
    
    setSavedSessions(prev => [newSession, ...prev]);
    setShowSaveModal(false);
    setSessionPoints([]);
  };

  const driveModeRef = useRef('Auto');

  useEffect(() => {
    driveModeRef.current = driveMode;
  }, [driveMode]);

  const sendBLECommand = async (commandString) => {
    if (!isBleSupported) {
      console.log("BLE not supported, simulating command:", commandString);
      return;
    }
    if (!isConnected || !connectedDevice.current) {
      console.warn("Device not connected");
      return;
    }
    try {
      const base64Value = safeEncode(commandString);
      await connectedDevice.current.writeCharacteristicWithResponseForService(
        SERVICE_UUID,
        RX_CHARACTERISTIC_UUID,
        base64Value
      );
      console.log("Sent BLE command:", commandString);
    } catch (e) {
      console.error("Failed to send BLE command:", e);
    }
  };
  const floatAccX = parseFloat(telemetry.accX) || 0;
  const floatAccY = parseFloat(telemetry.accY) || 0;
  
  const dotX = floatAccY * (80 / 1.5);
  const dotY = -floatAccX * (80 / 1.5);
  const distance = Math.sqrt(dotX * dotX + dotY * dotY);
  
  let finalDotX = dotX;
  let finalDotY = dotY;
  if (distance > 80) {
    finalDotX = (dotX / distance) * 80;
    finalDotY = (dotY / distance) * 80;
  }



  const getButtonText = () => {
    return isConnected ? 'Disconnect' : 'Connect';
  };
  
  const isButtonActive = () => {
    return isConnected;
  };

  const requestBluetoothPermissions = async () => {
    if (Platform.OS === 'android') {
      const apiLevel = parseInt(Platform.Version.toString(), 10);
      if (apiLevel >= 31) {
        const granted = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        ]);
        return granted['android.permission.BLUETOOTH_CONNECT'] === PermissionsAndroid.RESULTS.GRANTED;
      } else {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
        return granted === PermissionsAndroid.RESULTS.GRANTED;
      }
    }
    return true;
  };

  const connectToESP32 = async () => {
    const hasPermission = await requestBluetoothPermissions();
    if (!hasPermission) {
      setConnectionStatus("Permission Denied");
      return;
    }

    setConnectionStatus('Scanning for ESP32...');
    bleManager.startDeviceScan(null, null, async (error, device) => {
      if (error) {
        setConnectionStatus(`Scan Error: ${error.message}`);
        return;
      }

      if (!device || device.name !== 'Valve_Final_System') return;
      
      bleManager.stopDeviceScan();
      setConnectionStatus(`Found: ${device.name} - Connecting...`);
      
      try {
        try { await bleManager.cancelDeviceConnection(device.id); } catch(_) {}
        
        const connected = await bleManager.connectToDevice(device.id, {
          requestMTU: 512
        });
        connectedDevice.current = connected;
        
        setConnectionStatus('Discovering services...');
        await connected.discoverAllServicesAndCharacteristics();
        
        setConnectionStatus('Stabilizing...');
        await new Promise(resolve => setTimeout(resolve, 1500));
        
        setIsConnected(true);
        setBlePacketCount(0);
        setConnectionStatus('Connected');

        connected.monitorCharacteristicForService(
          SERVICE_UUID,
          TX_CHARACTERISTIC_UUID,
          (error, characteristic) => {
            if (error) {
              console.log("BLE Monitor Error:", error);
              return;
            }
            if (!characteristic || !characteristic.value) {
              return;
            }
            setBlePacketCount(c => c + 1);
            try {
              const dataString = safeDecode(characteristic.value);
              if (!dataString) return;
              
              const parts = dataString.split(',');
              if (parts.length >= 7) {
                const rawDist = parseFloat(parts[0]) || 0;
                
                // Exponential Moving Average filter (alpha = 0.15 for smooth suspension height)
                const alpha = 0.15;
                smoothedDistance.current = smoothedDistance.current * (1 - alpha) + rawDist * alpha;
                const newDist = smoothedDistance.current;

                const nAccX = parseFloat(parts[1]) || 0;
                const nAccY = parseFloat(parts[2]) || 0;
                const nRes = parseFloat(parts[3]) || 0;
                const newVel = parseFloat(parts[4]) || 0;
                const nState = parseInt(parts[5]) || 0;
                
                const nPwmRF = parseInt(parts[6]) || 0;
                let nPwmLF = nPwmRF;
                let nPwmRR = nPwmRF;
                let nPwmLR = nPwmRF;
                
                if (parts.length >= 10) {
                  nPwmLF = parseInt(parts[7]) || 0;
                  nPwmRR = parseInt(parts[8]) || 0;
                  nPwmLR = parseInt(parts[9]) || 0;
                }

                const rollOffset = nAccY * 6.0;
                const pitchOffset = nAccX * 4.0;
                
                const travelFR = newDist;
                const travelFL = 15.0 - rollOffset + pitchOffset;
                const travelRL = 15.0 - rollOffset - pitchOffset;
                const travelRR = 15.0 + rollOffset - pitchOffset;

                setTelemetry({
                  distanceCm: newDist,
                  travelFL: Math.max(2, Math.min(70, travelFL)),
                  travelFR: Math.max(2, Math.min(70, travelFR)),
                  travelRL: Math.max(2, Math.min(70, travelRL)),
                  travelRR: Math.max(2, Math.min(70, travelRR)),
                  accX: nAccX.toFixed(2), 
                  accY: nAccY.toFixed(2),
                  resultant: nRes.toFixed(2), 
                  velocity: newVel, 
                  stateID: nState, 
                  pwmRF: nPwmRF,
                  pwmLF: nPwmLF,
                  pwmRR: nPwmRR,
                  pwmLR: nPwmLR
                });

                if (isRecordingRef.current) {
                  setSessionPoints(prev => [...prev, {
                    time: prev.length * 0.2,
                    speed: newVel,
                    resultant: nRes,
                    accX: nAccX.toFixed(2),
                    accY: nAccY.toFixed(2),
                    travel: newDist,
                    step: nPwmRF,
                    stepLF: nPwmLF,
                    stepRR: nPwmRR,
                    stepLR: nPwmLR,
                    mode: driveModeRef.current
                  }]);
                }

                if (Math.random() > 0.75) {
                  setHistory(h => ({
                    velocity: [...h.velocity.slice(1), newVel],
                    acceleration: [...h.acceleration.slice(1), nRes],
                    distance: [...h.distance.slice(1), newDist],
                  }));
                }
              }
            } catch (e) {
              console.error("BLE Parse Error:", e);
            }
          }
        );
      } catch (e) {
        setConnectionStatus(`Failed: ${e.message || e}`);
        setIsConnected(false);
      }
    });
  };

  const disconnectFromESP32 = async () => {
    if (connectedDevice.current) {
      await bleManager.cancelDeviceConnection(connectedDevice.current.id);
      connectedDevice.current = null;
    }
    setIsConnected(false);
    setConnectionStatus('Disconnected');
  };

  const handleConnectPress = () => {
    if (isConnected) {
      disconnectFromESP32();
    } else {
      connectToESP32();
    }
  };

  const chartConfig = (colorHex) => ({
    backgroundColor: colors.card,
    backgroundGradientFrom: colors.card,
    backgroundGradientTo: colors.card,
    decimalPlaces: 1, 
    color: (opacity = 1) => colorHex,
    labelColor: (opacity = 1) => `rgba(255, 255, 255, ${opacity * 0.5})`,
    style: { borderRadius: 16 },
    propsForDots: { r: "0" },
    propsForBackgroundLines: { strokeDasharray: "4", stroke: "rgba(255,255,255,0.05)" }
  });

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>ActiveRide</Text>
            <Text style={styles.subtitle} numberOfLines={2}>
              {connectionStatus}
            </Text>
          </View>
          <TouchableOpacity 
            style={[styles.connectBtn, isButtonActive() && styles.connectBtnActive]}
            onPress={handleConnectPress}
          >
            <Zap color={isButtonActive() ? colors.bg : colors.accent} size={20} />
            <Text style={[styles.connectBtnText, isButtonActive() && styles.connectBtnTextActive]}>
              {getButtonText()}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.row}>
          <View style={[styles.card, { flex: 1, marginRight: 10 }]}>
            <View style={styles.cardHeader}>
              <Gauge color={colors.accent} size={20} />
              <Text style={styles.cardTitle}>Velocity</Text>
            </View>
            <Text style={styles.mainValue}>{telemetry.velocity.toFixed(0)} <Text style={styles.unit}>km/h</Text></Text>
          </View>

          <View style={[styles.card, { flex: 1 }]}>
            <View style={styles.cardHeader}>
              <Activity color={colors.track} size={20} />
              <Text style={styles.cardTitle}>G-Force</Text>
            </View>
            <Text style={styles.mainValue}>{telemetry.resultant} <Text style={styles.unit}>g</Text></Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Gauge color={colors.accent} size={18} />
            <Text style={styles.cardTitle}>Velocity History</Text>
          </View>
          <LineChart
            data={{ labels: [], datasets: [{ data: history.velocity }] }}
            width={chartWidth}
            height={160}
            chartConfig={chartConfig(`rgba(14, 165, 233, 1)`)}
            bezier
            withInnerLines={true}
            withOuterLines={false}
            style={styles.chartStyle}
          />
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Activity color={colors.track} size={18} />
            <Text style={styles.cardTitle}>G-Force Vector Map</Text>
          </View>
          <View style={styles.gForceContainer}>
            <View style={styles.gForceTarget}>
              <View style={[styles.gForceRing, { width: 160, height: 160, borderRadius: 80, top: 19, left: 19 }]} />
              <View style={[styles.gForceRing, { width: 106.6, height: 106.6, borderRadius: 53.3, top: 45.7, left: 45.7 }]} />
              <View style={[styles.gForceRing, { width: 53.3, height: 53.3, borderRadius: 26.6, top: 72.3, left: 72.3 }]} />
              
              <View style={[styles.gForceAxisH, { top: 99.5, left: 10, right: 10 }]} />
              <View style={[styles.gForceAxisV, { left: 99.5, top: 10, bottom: 10 }]} />
              
              <Text style={[styles.gForceLabel, { top: 6, left: 0, right: 0, textAlign: 'center' }]}>FRONT</Text>
              <Text style={[styles.gForceLabel, { bottom: 6, left: 0, right: 0, textAlign: 'center' }]}>REAR</Text>
              <Text style={[styles.gForceLabel, { left: 6, top: 92, width: 40 }]}>LEFT</Text>
              <Text style={[styles.gForceLabel, { right: 6, top: 92, width: 40, textAlign: 'right' }]}>RIGHT</Text>
              
              <Text style={[styles.gForceScale, { top: 88, left: 116 }]}>0.5G</Text>
              <Text style={[styles.gForceScale, { top: 88, left: 143 }]}>1.0G</Text>
              <Text style={[styles.gForceScale, { top: 88, left: 170 }]}>1.5G</Text>
              
              <View 
                style={[
                  styles.gForceDot, 
                  { 
                    left: 100 + finalDotX - 8,
                    top: 100 + finalDotY - 8,
                  }
                ]} 
              />
            </View>
            
            <View style={styles.gForceLegend}>
              <View style={styles.legendCol}>
                <Text style={styles.legendLabel}>Longitudinal</Text>
                <Text style={[styles.legendValue, { color: floatAccX >= 0 ? colors.comfort : colors.sport }]}>
                  {floatAccX >= 0 ? '+' : ''}{floatAccX.toFixed(2)} G
                </Text>
              </View>
              <View style={styles.legendCol}>
                <Text style={styles.legendLabel}>Lateral</Text>
                <Text style={[styles.legendValue, { color: floatAccY >= 0 ? colors.comfort : colors.sport }]}>
                  {floatAccY >= 0 ? '+' : ''}{floatAccY.toFixed(2)} G
                </Text>
              </View>
              <View style={styles.legendCol}>
                <Text style={styles.legendLabel}>Total G-Force</Text>
                <Text style={[styles.legendValue, { color: colors.track, fontWeight: 'bold' }]}>
                  {parseFloat(telemetry.resultant).toFixed(2)} G
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Activity color={colors.track} size={18} />
            <Text style={styles.cardTitle}>G-Force Telemetry History</Text>
          </View>
          <LineChart
            data={{ labels: [], datasets: [{ data: history.acceleration }] }}
            width={chartWidth}
            height={160}
            chartConfig={chartConfig(`rgba(245, 158, 11, 1)`)}
            bezier
            withInnerLines={true}
            withOuterLines={false}
            style={styles.chartStyle}
          />
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Route color={colors.comfort} size={18} />
            <Text style={styles.cardTitle}>Suspension Travel</Text>
          </View>
          
          <View style={styles.travelBarsContainer}>
            <TravelBar label="FL" value={null} isActive={false} maxCm={70} />
            <TravelBar label="FR (Active)" value={telemetry.travelFR} isActive={true} maxCm={70} />
            <TravelBar label="RL" value={null} isActive={false} maxCm={70} />
            <TravelBar label="RR" value={null} isActive={false} maxCm={70} />
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Car color={colors.textMain} size={20} />
            <Text style={styles.cardTitle}>Suspension Stiffness</Text>
          </View>

          <View style={styles.carChassis}>
            <View style={styles.axle}>
              <WheelIndicator position="FL" step={telemetry.pwmLF} />
              <WheelIndicator position="FR" step={telemetry.pwmRF} />
            </View>
            <View style={styles.carBody}>
              <Image 
                source={require('./assets/car_silhouette.png')} 
                style={styles.carImage} 
                resizeMode="contain"
              />
            </View>
            <View style={styles.axle}>
              <WheelIndicator position="RL" step={telemetry.pwmLR} />
              <WheelIndicator position="RR" step={telemetry.pwmRR} />
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Sliders color={colors.textMain} size={20} />
            <Text style={styles.cardTitle}>Drive Mode</Text>
          </View>
          
          <View style={styles.modeContainer}>
            {['Auto', 'Manual'].map((mode) => {
              const isSelected = driveMode === mode;
              const modeColor = mode === 'Auto' ? colors.comfort : colors.sport;

              return (
                <TouchableOpacity
                  key={mode}
                  style={[
                    styles.modeBtn,
                    isSelected && { backgroundColor: modeColor, borderColor: modeColor }
                  ]}
                  onPress={() => {
                    setDriveMode(mode);
                    if (mode === 'Auto') {
                      sendBLECommand('A');
                    } else {
                      sendBLECommand(`M:${manualStiffnessAll}`);
                    }
                  }}
                >
                  <Text style={[styles.modeBtnText, isSelected && { color: colors.bg, fontWeight: 'bold' }]}>
                    {mode === 'Auto' ? 'AUTOMATIC' : 'MANUAL'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

            <View style={styles.stiffnessSliderContainer}>
              <Text style={styles.stiffnessTitle}>
                Master Stiffness (All Wheels): <Text style={{color: colors.sport, fontWeight: 'bold'}}>{Math.round((manualStiffnessAll / 8) * 100)}%</Text>
              </Text>
              <Text style={styles.stiffnessStepDesc}>PWM Step: {8 - manualStiffnessAll}/8 (Sets all wheels simultaneously)</Text>
              
              <View style={styles.sliderTrackContainer}>
                <View style={styles.sliderTrackBg}>
                  <View style={[styles.sliderTrackFill, { width: `${(manualStiffnessAll / 8) * 100}%` }]} />
                  <View style={[styles.sliderKnob, { left: `${(manualStiffnessAll / 8) * 100}%` }]} />
                </View>
                <View style={styles.sliderTouchOverlay}>
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((step) => (
                    <TouchableOpacity
                      key={step}
                      style={styles.sliderTouchZone}
                      activeOpacity={1}
                      onPress={() => {
                        setManualStiffnessAll(step);
                        setManualStiffnessRF(step);
                        setManualStiffnessLF(step);
                        setManualStiffnessRR(step);
                        setManualStiffnessLR(step);
                        sendBLECommand(`M:${step}`);
                      }}
                    />
                  ))}
                </View>
              </View>

              <View style={styles.sliderLabelsRow}>
                {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((step) => (
                  <Text 
                    key={step} 
                    style={[
                      styles.sliderLabelText, 
                      manualStiffnessAll === step && { color: colors.sport, fontWeight: 'bold' }
                    ]}
                  >
                    {step}
                  </Text>
                ))}
              </View>

              <Text style={[styles.stiffnessTitle, { marginTop: 24, marginBottom: 4 }]}>
                Individual Fine-Tuning:
              </Text>
              <Text style={styles.stiffnessStepDesc}>Adjust each wheel independently</Text>
              
              <View style={styles.individualGridContainer}>
                <View style={styles.gridRow}>
                  <View style={styles.gridCell}>
                    <Text style={styles.gridCellLabel}>Front Left (FL)</Text>
                    <View style={styles.gridCellControls}>
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.max(0, manualStiffnessLF - 1);
                          setManualStiffnessLF(nextVal);
                          sendBLECommand(`M:LF:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>-</Text>
                      </TouchableOpacity>
                      
                      <View style={styles.gridCellValBox}>
                        <Text style={styles.gridCellVal}>{manualStiffnessLF}/8</Text>
                        <Text style={styles.gridCellPercent}>{Math.round((manualStiffnessLF / 8) * 100)}%</Text>
                      </View>
                      
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.min(8, manualStiffnessLF + 1);
                          setManualStiffnessLF(nextVal);
                          sendBLECommand(`M:LF:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.gridCell}>
                    <Text style={styles.gridCellLabel}>Front Right (FR)</Text>
                    <View style={styles.gridCellControls}>
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.max(0, manualStiffnessRF - 1);
                          setManualStiffnessRF(nextVal);
                          sendBLECommand(`M:RF:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>-</Text>
                      </TouchableOpacity>
                      
                      <View style={styles.gridCellValBox}>
                        <Text style={styles.gridCellVal}>{manualStiffnessRF}/8</Text>
                        <Text style={styles.gridCellPercent}>{Math.round((manualStiffnessRF / 8) * 100)}%</Text>
                      </View>
                      
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.min(8, manualStiffnessRF + 1);
                          setManualStiffnessRF(nextVal);
                          sendBLECommand(`M:RF:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>

                <View style={styles.gridRow}>
                  <View style={styles.gridCell}>
                    <Text style={styles.gridCellLabel}>Rear Left (RL)</Text>
                    <View style={styles.gridCellControls}>
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.max(0, manualStiffnessLR - 1);
                          setManualStiffnessLR(nextVal);
                          sendBLECommand(`M:LR:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>-</Text>
                      </TouchableOpacity>
                      
                      <View style={styles.gridCellValBox}>
                        <Text style={styles.gridCellVal}>{manualStiffnessLR}/8</Text>
                        <Text style={styles.gridCellPercent}>{Math.round((manualStiffnessLR / 8) * 100)}%</Text>
                      </View>
                      
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.min(8, manualStiffnessLR + 1);
                          setManualStiffnessLR(nextVal);
                          sendBLECommand(`M:LR:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.gridCell}>
                    <Text style={styles.gridCellLabel}>Rear Right (RR)</Text>
                    <View style={styles.gridCellControls}>
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.max(0, manualStiffnessRR - 1);
                          setManualStiffnessRR(nextVal);
                          sendBLECommand(`M:RR:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>-</Text>
                      </TouchableOpacity>
                      
                      <View style={styles.gridCellValBox}>
                        <Text style={styles.gridCellVal}>{manualStiffnessRR}/8</Text>
                        <Text style={styles.gridCellPercent}>{Math.round((manualStiffnessRR / 8) * 100)}%</Text>
                      </View>
                      
                      <TouchableOpacity 
                        style={styles.gridBtn} 
                        onPress={() => {
                          const nextVal = Math.min(8, manualStiffnessRR + 1);
                          setManualStiffnessRR(nextVal);
                          sendBLECommand(`M:RR:${nextVal}`);
                        }}
                      >
                        <Text style={styles.gridBtnText}>+</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              </View>
            </View>
          )}
        </View>

        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Activity color={colors.sport} size={20} />
            <Text style={styles.cardTitle}>Telemetry Recorder</Text>
          </View>
          
          {isRecording ? (
            <View style={styles.recorderActiveContainer}>
              <View style={styles.recorderBadgeRow}>
                <View style={styles.recordingBlinker} />
                <Text style={styles.recordingBlinkerText}>RECORDING RUN ACTIVE</Text>
              </View>
              
              <View style={styles.recorderStatsGrid}>
                <View style={styles.recorderStatItem}>
                  <Text style={styles.recorderStatLabel}>Elapsed Time</Text>
                  <Text style={styles.recorderStatVal}>{recordingDuration}s</Text>
                </View>
                <View style={styles.recorderStatItem}>
                  <Text style={styles.recorderStatLabel}>Data Points</Text>
                  <Text style={styles.recorderStatVal}>{sessionPoints.length}</Text>
                </View>
                <View style={styles.recorderStatItem}>
                  <Text style={styles.recorderStatLabel}>Live G-Force</Text>
                  <Text style={styles.recorderStatVal}>{parseFloat(telemetry.resultant).toFixed(2)} G</Text>
                </View>
              </View>
              
              <TouchableOpacity style={styles.stopRecBtn} onPress={stopRecording}>
                <Text style={styles.stopRecBtnText}>Stop & Save Telemetry Run</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.recorderIdleContainer}>
              <Text style={styles.recorderIdleDesc}>
                Record real-time suspension travel and G-forces during a test run to inspect and export the graphs later.
              </Text>
              
              <TouchableOpacity style={styles.startRecBtn} onPress={startRecording}>
                <View style={styles.startRecBtnDot} />
                <Text style={styles.startRecBtnText}>START TELEMETRY REC</Text>
              </TouchableOpacity>
              
              {savedSessions.length > 0 && (
                <View style={styles.savedSessionsContainer}>
                  <Text style={styles.savedSessionsTitle}>Completed Runs ({savedSessions.length})</Text>
                  {savedSessions.map((session) => (
                    <View key={session.id} style={styles.sessionRowItem}>
                      <View style={{flex: 1}}>
                        <Text style={styles.sessionItemName}>{session.name}</Text>
                        <Text style={styles.sessionItemMeta}>{session.timestamp} | {session.duration}s ({session.pointsCount} pts)</Text>
                      </View>
                      <View style={{flexDirection: 'row', gap: 8}}>
                        <TouchableOpacity 
                          style={styles.inspectSessionBtn} 
                          onPress={() => setSelectedSession(session)}
                        >
                          <Text style={styles.inspectSessionBtnText}>Analyze</Text>
                        </TouchableOpacity>
                        <TouchableOpacity 
                          style={styles.deleteSessionBtn} 
                          onPress={() => setSavedSessions(prev => prev.filter(s => s.id !== session.id))}
                        >
                          <Text style={styles.deleteSessionBtnText}>Delete</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>

        <View style={{height: 40}} />
      </ScrollView>

      {showSaveModal && (
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Save Telemetry Run</Text>
            <Text style={styles.modalDesc}>Give this session a name to locate it in your Ar-Ge logs:</Text>
            
            {(() => {
              const { TextInput } = require('react-native');
              return (
                <TextInput
                  style={styles.modalInput}
                  value={sessionName}
                  onChangeText={setSessionName}
                  placeholder="e.g. Braking Test 1"
                  placeholderTextColor={colors.textMuted}
                />
              );
            })()}

            <View style={styles.modalButtonRow}>
              <TouchableOpacity 
                style={[styles.modalBtn, { backgroundColor: colors.sport }]} 
                onPress={saveSession}
              >
                <Text style={[styles.modalBtnText, { color: colors.bg, fontWeight: 'bold' }]}>Save Run</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={[styles.modalBtn, { borderColor: 'rgba(255, 255, 255, 0.1)', borderWidth: 1 }]} 
                onPress={() => {
                  setShowSaveModal(false);
                  setSessionPoints([]);
                }}
              >
                <Text style={styles.modalBtnText}>Discard</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {selectedSession && (
        <View style={styles.analyzerOverlay}>
          <SafeAreaView style={{flex: 1, width: '100%'}}>
            <ScrollView contentContainerStyle={styles.analyzerScroll}>
              <View style={styles.analyzerHeader}>
                <Text style={styles.analyzerTitle}>{selectedSession.name}</Text>
                <Text style={styles.analyzerSubtitle}>Logged on {selectedSession.timestamp}</Text>
              </View>
              
              <View style={styles.analyzerStatsGrid}>
                <View style={styles.analyzerStatCard}>
                  <Text style={styles.analyzerStatLabel}>Duration</Text>
                  <Text style={styles.analyzerStatVal}>{selectedSession.duration}s</Text>
                </View>
                <View style={styles.analyzerStatCard}>
                  <Text style={[styles.analyzerStatLabel, {color: colors.sport}]}>Peak G-Force</Text>
                  <Text style={[styles.analyzerStatVal, {color: colors.sport}]}>{selectedSession.stats.maxG.toFixed(2)} G</Text>
                </View>
                <View style={styles.analyzerStatCard}>
                  <Text style={[styles.analyzerStatLabel, {color: colors.comfort}]}>Suspension Travel</Text>
                  <Text style={[styles.analyzerStatVal, {color: colors.comfort}]}>
                    {selectedSession.stats.minTravel.toFixed(1)}-{selectedSession.stats.maxTravel.toFixed(1)} cm
                  </Text>
                </View>
                <View style={styles.analyzerStatCard}>
                  <Text style={[styles.analyzerStatLabel, {color: colors.accent}]}>Peak Velocity</Text>
                  <Text style={[styles.analyzerStatVal, {color: colors.accent}]}>{selectedSession.stats.maxSpeed.toFixed(0)} km/h</Text>
                </View>
              </View>
              
              <View style={styles.analyzerChartCard}>
                <Text style={styles.analyzerChartTitle}>Session G-Force & Travel Plot</Text>
                <LineChart
                  data={{
                    labels: [],
                    datasets: [
                      {
                        data: selectedSession.data.map(p => p.resultant),
                        color: (opacity = 1) => `rgba(245, 158, 11, ${opacity})`,
                        strokeWidth: 2
                      },
                      {
                        data: selectedSession.data.map(p => p.travel),
                        color: (opacity = 1) => `rgba(16, 185, 129, ${opacity})`,
                        strokeWidth: 1.5
                      }
                    ]
                  }}
                  width={chartWidth}
                  height={200}
                  chartConfig={{
                    backgroundColor: colors.card,
                    backgroundGradientFrom: colors.card,
                    backgroundGradientTo: colors.card,
                    decimalPlaces: 1, 
                    color: (opacity = 1) => `rgba(255, 255, 255, ${opacity * 0.1})`,
                    labelColor: (opacity = 1) => `rgba(255, 255, 255, ${opacity * 0.5})`,
                    style: { borderRadius: 16 },
                    propsForDots: { r: "0" },
                    propsForBackgroundLines: { strokeDasharray: "4", stroke: "rgba(255,255,255,0.03)" }
                  }}
                  bezier
                  style={styles.chartStyle}
                />
                <View style={styles.analyzerLegendRow}>
                  <View style={styles.analyzerLegendItem}>
                    <View style={[styles.legendDot, {backgroundColor: colors.track}]} />
                    <Text style={styles.legendDotText}>Resultant G-Force (G)</Text>
                  </View>
                  <View style={styles.analyzerLegendItem}>
                    <View style={[styles.legendDot, {backgroundColor: colors.comfort}]} />
                    <Text style={styles.legendDotText}>FR Suspension Travel (cm)</Text>
                  </View>
                </View>
              </View>
              
              <View style={styles.analyzerChartCard}>
                <Text style={styles.analyzerChartTitle}>CSV Telemetry Raw Log</Text>
                <Text style={styles.csvDesc}>Copy and paste this raw CSV block into Excel/MATLAB for desktop plotting:</Text>
                {(() => {
                  const { TextInput } = require('react-native');
                  const csvHeader = "Time(s),Speed(km/h),ResultantG(G),AccX(G),AccY(G),FR_Travel(cm),RF_PWM,LF_PWM,RR_PWM,LR_PWM,DriveMode\n";
                  const csvRows = selectedSession.data.map(p => {
                    const stepLF = p.stepLF !== undefined ? p.stepLF : p.step;
                    const stepRR = p.stepRR !== undefined ? p.stepRR : p.step;
                    const stepLR = p.stepLR !== undefined ? p.stepLR : p.step;
                    return `${p.time.toFixed(1)},${p.speed.toFixed(1)},${p.resultant.toFixed(2)},${parseFloat(p.accX).toFixed(2)},${parseFloat(p.accY).toFixed(2)},${p.travel.toFixed(2)},${p.step},${stepLF},${stepRR},${stepLR},${p.mode}`;
                  }).join('\n');
                  return (
                    <TextInput
                      multiline
                      editable={false}
                      selectTextOnFocus
                      style={styles.csvDataBox}
                      value={csvHeader + csvRows}
                    />
                  );
                })()}
              </View>
              
              <TouchableOpacity style={styles.closeAnalyzerBtn} onPress={() => setSelectedSession(null)}>
                <Text style={styles.closeAnalyzerBtnText}>Close Analyzer</Text>
              </TouchableOpacity>
              <View style={{height: 50}} />
            </ScrollView>
          </SafeAreaView>
        </View>
      )}
    </SafeAreaView>
  );
}

const TravelBar = ({ label, value, isActive, maxCm = 70 }) => {
  const percentage = isActive ? Math.max(0, Math.min(100, (value / maxCm) * 100)) : 0;
  
  return (
    <View style={styles.travelBarWrapper}>
      <Text style={[styles.travelBarLabel, isActive && { color: colors.comfort }]}>{label}</Text>
      
      <View style={styles.travelBarTrack}>
        {isActive ? (
          <View style={[styles.travelBarFill, { height: `${percentage}%` }]} />
        ) : (
          <View style={styles.travelBarEmptyFill} />
        )}
      </View>
      
      <Text style={[styles.travelBarValue, isActive && { color: colors.textMain }]}>
        {isActive ? `${value.toFixed(1)}` : '-'}
        {isActive && <Text style={styles.travelBarUnit}> cm</Text>}
      </Text>
    </View>
  );
};

const WheelIndicator = ({ position, step }) => {
  const percentage = (step / 8) * 100;
  let color = colors.comfort;
  if (step > 2 && step <= 5) color = colors.accent;
  if (step > 5) color = colors.sport;

  return (
    <View style={styles.wheelContainer}>
      <Text style={styles.wheelLabel}>{position}</Text>
      <View style={styles.wheelBarBg}>
        <View style={[styles.wheelBarFill, { height: `${percentage}%`, backgroundColor: color }]} />
      </View>
      <Text style={[styles.wheelValue, { color }]}>{Math.round(percentage)}%</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  scrollContent: { padding: 20 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 30, marginTop: 10 },
  title: { fontSize: 24, fontWeight: '800', color: colors.textMain, letterSpacing: 1 },
  subtitle: { fontSize: 14, color: colors.accent, marginTop: 4, fontWeight: 'bold' },
  connectBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.accent, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, gap: 8 },
  connectBtnActive: { backgroundColor: colors.accent },
  connectBtnText: { color: colors.accent, fontWeight: '600' },
  connectBtnTextActive: { color: colors.bg },
  row: { flexDirection: 'row', marginBottom: 16 },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 20, marginBottom: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.05)' },
  cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 10 },
  cardTitle: { color: colors.textMuted, fontSize: 16, fontWeight: '600' },
  cardDesc: { color: colors.textMuted, fontSize: 12, marginBottom: 20 },
  mainValue: { fontSize: 42, fontWeight: '800', color: colors.textMain },
  unit: { fontSize: 16, color: colors.textMuted, fontWeight: '400' },
  chartStyle: { marginVertical: 8, borderRadius: 16, marginLeft: -20 },
  carChassis: { alignItems: 'center', marginVertical: 10 },
  axle: { flexDirection: 'row', justifyContent: 'space-between', width: 220, marginBottom: 10 },
  carBody: { width: 120, height: 180, justifyContent: 'center', alignItems: 'center', marginVertical: 10 },
  carImage: { width: 120, height: 180, opacity: 0.95, transform: [{ scale: 1.3 }] },
  wheelContainer: { alignItems: 'center' },
  wheelLabel: { color: colors.textMuted, fontSize: 12, marginBottom: 8, fontWeight: 'bold' },
  wheelBarBg: { width: 14, height: 80, backgroundColor: 'rgba(255, 255, 255, 0.1)', borderRadius: 8, justifyContent: 'flex-end', overflow: 'hidden' },
  wheelBarFill: { width: '100%', borderRadius: 8 },
  wheelValue: { marginTop: 8, fontSize: 14, fontWeight: 'bold' },
  
  travelBarsContainer: { flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-end', height: 160, marginTop: 10, marginBottom: 5 },
  travelBarWrapper: { alignItems: 'center', flex: 1 },
  travelBarLabel: { color: colors.textMuted, fontSize: 12, fontWeight: 'bold', marginBottom: 8 },
  travelBarTrack: { width: 24, height: 100, backgroundColor: 'rgba(255, 255, 255, 0.03)', borderColor: 'rgba(255, 255, 255, 0.08)', borderWidth: 1, borderRadius: 6, justifyContent: 'flex-end', overflow: 'hidden' },
  travelBarFill: { width: '100%', backgroundColor: colors.comfort, borderRadius: 4, shadowColor: colors.comfort, shadowOffset: { width: 0, height: -2 }, shadowOpacity: 0.8, shadowRadius: 4 },
  travelBarEmptyFill: { height: 0 },
  travelBarValue: { marginTop: 8, fontSize: 13, color: colors.textMuted, fontWeight: '600' },
  travelBarUnit: { fontSize: 10, color: colors.textMuted },
  
  modeContainer: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  modeBtn: { flex: 1, paddingVertical: 14, alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.1)' },
  modeBtnText: { color: colors.textMain, fontWeight: '600' },
  
  gForceContainer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', marginVertical: 5 },
  gForceTarget: { width: 200, height: 200, backgroundColor: 'rgba(255, 255, 255, 0.01)', borderRadius: 100, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)', position: 'relative', justifyContent: 'center', alignItems: 'center' },
  gForceRing: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.06)', borderStyle: 'dashed' },
  gForceAxisH: { position: 'absolute', width: '90%', height: 1, backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  gForceAxisV: { position: 'absolute', width: 1, height: '90%', backgroundColor: 'rgba(255, 255, 255, 0.06)' },
  gForceLabel: { position: 'absolute', fontSize: 9, color: colors.textMuted, fontWeight: '700', letterSpacing: 0.5 },
  gForceScale: { position: 'absolute', fontSize: 8, color: 'rgba(255, 255, 255, 0.2)', fontWeight: '600' },
  gForceDot: { position: 'absolute', width: 16, height: 16, borderRadius: 8, backgroundColor: colors.track, borderWidth: 2, borderColor: colors.textMain, shadowColor: colors.track, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 1, shadowRadius: 8, elevation: 6 },
  gForceLegend: { flex: 1, marginLeft: 16, gap: 8 },
  legendCol: { marginBottom: 8, borderBottomWidth: 1, borderBottomColor: 'rgba(255, 255, 255, 0.03)', paddingBottom: 4 },
  legendLabel: { color: colors.textMuted, fontSize: 11, marginBottom: 2 },
  legendValue: { fontSize: 13, fontWeight: '700' },

  stiffnessSliderContainer: { marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.05)' },
  stiffnessTitle: { color: colors.textMain, fontSize: 14, fontWeight: '600', marginBottom: 4 },
  stiffnessStepDesc: { color: colors.textMuted, fontSize: 12, marginBottom: 8 },
  sliderTrackContainer: { height: 40, justifyContent: 'center', position: 'relative', marginVertical: 8 },
  sliderTrackBg: { height: 8, backgroundColor: 'rgba(255, 255, 255, 0.1)', borderRadius: 4, position: 'relative' },
  sliderTrackFill: { height: '100%', backgroundColor: colors.sport, borderRadius: 4 },
  sliderKnob: { position: 'absolute', width: 24, height: 24, borderRadius: 12, backgroundColor: colors.textMain, borderColor: colors.sport, borderWidth: 3, top: -8, marginLeft: -12, shadowColor: colors.sport, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.5, shadowRadius: 4, elevation: 4 },
  sliderTouchOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'row' },
  sliderTouchZone: { flex: 1, height: '100%' },
  sliderLabelsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2, marginTop: 4 },
  sliderLabelText: { color: colors.textMuted, fontSize: 11, width: 20, textAlign: 'center' },

  recorderActiveContainer: { alignItems: 'center', marginVertical: 5 },
  recorderBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 },
  recordingBlinker: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.sport, shadowColor: colors.sport, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 1, shadowRadius: 5, elevation: 4 },
  recordingBlinkerText: { color: colors.sport, fontSize: 13, fontWeight: 'bold', letterSpacing: 0.5 },
  recorderStatsGrid: { flexDirection: 'row', width: '100%', justifyContent: 'space-around', backgroundColor: 'rgba(0,0,0,0.15)', paddingVertical: 12, borderRadius: 12, marginBottom: 16 },
  recorderStatItem: { alignItems: 'center' },
  recorderStatLabel: { color: colors.textMuted, fontSize: 11, marginBottom: 4 },
  recorderStatVal: { color: colors.textMain, fontSize: 18, fontWeight: 'bold' },
  stopRecBtn: { width: '100%', paddingVertical: 12, borderRadius: 12, backgroundColor: colors.sport, justifyContent: 'center', alignItems: 'center' },
  stopRecBtnText: { color: colors.bg, fontSize: 14, fontWeight: 'bold' },
  
  recorderIdleContainer: { marginVertical: 5 },
  recorderIdleDesc: { color: colors.textMuted, fontSize: 12, lineHeight: 18, marginBottom: 16 },
  startRecBtn: { flexDirection: 'row', alignItems: 'center', width: '100%', paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.sport, justifyContent: 'center', gap: 8, backgroundColor: 'rgba(239, 68, 68, 0.03)' },
  startRecBtnDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.sport },
  startRecBtnText: { color: colors.sport, fontSize: 14, fontWeight: 'bold' },
  
  savedSessionsContainer: { marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255, 0.05)' },
  savedSessionsTitle: { color: colors.textMain, fontSize: 13, fontWeight: 'bold', marginBottom: 12 },
  sessionRowItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255, 255, 255, 0.03)' },
  sessionItemName: { color: colors.textMain, fontSize: 13, fontWeight: '600' },
  sessionItemMeta: { color: colors.textMuted, fontSize: 11, marginTop: 2 },
  inspectSessionBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: colors.accent },
  inspectSessionBtnText: { color: colors.bg, fontSize: 12, fontWeight: 'bold' },
  deleteSessionBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.1)' },
  deleteSessionBtnText: { color: colors.textMuted, fontSize: 12 },
  
  modalOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', alignItems: 'center', zIndex: 1000 },
  modalContent: { width: width - 60, padding: 24, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)' },
  modalTitle: { color: colors.textMain, fontSize: 16, fontWeight: 'bold', marginBottom: 8 },
  modalDesc: { color: colors.textMuted, fontSize: 12, lineHeight: 18, marginBottom: 16 },
  modalInput: { height: 44, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.1)', paddingHorizontal: 12, color: colors.textMain, fontSize: 13, backgroundColor: 'rgba(0,0,0,0.2)', marginBottom: 20 },
  modalButtonRow: { flexDirection: 'row', gap: 10 },
  modalBtn: { flex: 1, height: 42, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  modalBtnText: { color: colors.textMain, fontSize: 13 },
  
  analyzerOverlay: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.bg, zIndex: 2000, padding: 20 },
  analyzerScroll: { paddingVertical: 10 },
  analyzerHeader: { marginBottom: 20 },
  analyzerTitle: { color: colors.textMain, fontSize: 22, fontWeight: '800' },
  analyzerSubtitle: { color: colors.accent, fontSize: 12, marginTop: 4 },
  analyzerStatsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 20 },
  analyzerStatCard: { flex: 1, minWidth: '45%', backgroundColor: colors.card, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)' },
  analyzerStatLabel: { color: colors.textMuted, fontSize: 11, marginBottom: 4 },
  analyzerStatVal: { color: colors.textMain, fontSize: 18, fontWeight: 'bold' },
  analyzerChartCard: { backgroundColor: colors.card, borderRadius: 16, padding: 16, marginBottom: 20, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)' },
  analyzerChartTitle: { color: colors.textMain, fontSize: 14, fontWeight: 'bold', marginBottom: 12 },
  analyzerLegendRow: { flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 12 },
  analyzerLegendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendDotText: { color: colors.textMuted, fontSize: 10, fontWeight: '500' },
  csvDesc: { color: colors.textMuted, fontSize: 11, lineHeight: 16, marginBottom: 10 },
  csvDataBox: { height: 120, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.05)', backgroundColor: 'rgba(0,0,0,0.3)', padding: 10, color: colors.textMuted, fontSize: 9, fontFamily: Platform.OS === 'ios' ? 'Courier New' : 'monospace', textAlignVertical: 'top' },
  closeAnalyzerBtn: { width: '100%', paddingVertical: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.accent, justifyContent: 'center', alignItems: 'center' },
  closeAnalyzerBtnText: { color: colors.accent, fontSize: 14, fontWeight: 'bold' },
  
  individualGridContainer: { marginTop: 16, gap: 10 },
  gridRow: { flexDirection: 'row', gap: 10 },
  gridCell: { flex: 1, backgroundColor: 'rgba(0,0,0,0.15)', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.03)' },
  gridCellLabel: { fontSize: 11, color: colors.textMuted, fontWeight: 'bold', marginBottom: 8, textAlign: 'center' },
  gridCellControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  gridBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.card, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  gridBtnText: { color: colors.textMain, fontSize: 18, fontWeight: 'bold' },
  gridCellValBox: { alignItems: 'center' },
  gridCellVal: { fontSize: 14, color: colors.sport, fontWeight: 'bold' },
  gridCellPercent: { fontSize: 9, color: colors.textMuted }
});
